const crypto = require('crypto');
const { db } = require('../../../config/db');
const acreditacionRepository = require('../repositories/acreditacion.repository');
const participantesRepository = require('../../participantes/repositories/participantes.repository');
const gruposRepository = require('../../grupos/repositories/grupos.repository');
const eventosRepository = require('../../eventos/repositories/eventos.repository');
const pagosInscripcionService = require('../../pagos/services/pagosInscripcion.service');
const { emitirAEvento } = require('../../../sockets/emitter');
const EVENTOS_WS = require('../../../sockets/events');
const { desencriptar } = require('../../../utils/encryption');
const { eventoEstaCerrado } = require('../../eventos/services/eventos.service');
const { getOrSet, invalidar } = require('../../../utils/cache');

/**
 * Crea una sesión de acreditador — identidad efímera para el día del evento.
 * No requiere cuenta de usuario, solo nombre y apellido.
 */
async function crearSesion(orgId, datos) {
  const evento = await eventosRepository.buscarPorId(datos.eventoId);
  if (!evento) {
    const error = new Error('Evento no encontrado');
    error.status = 404;
    throw error;
  }

  // Si no viene orgId (acceso público), lo tomamos del evento
  const orgIdFinal = orgId ?? evento.org_id;

  const sesion = await acreditacionRepository.crearSesion({
    orgId: orgIdFinal,
    eventoId: datos.eventoId,
    puntoAccesoId: datos.puntoAccesoId,
    nombre: datos.nombre,
    apellido: datos.apellido,
  });

  invalidar(`evento:${datos.eventoId}`);
  return sesion;
}

async function exigirSesion(eventoId, acreditadorId) {
  const sesion = await acreditacionRepository.buscarSesionPorId(acreditadorId);
  if (!sesion || sesion.evento_id !== eventoId) {
    const error = new Error('Sesión de acreditación inválida');
    error.status = 403;
    throw error;
  }
}

/**
 * Escanea un QR y devuelve los datos del participante.
 * Si es un referente, devuelve también los integrantes de su grupo
 * para la acreditación grupal.
 *
 * No acredita todavía — solo resuelve el QR y devuelve datos para
 * que el acreditador confirme antes de marcar presentes.
 */
async function escanearQr(qrPersonal, eventoId) {
  const participante = await participantesRepository.buscarPorQr(qrPersonal);

  if (!participante) {
    const error = new Error('QR inválido o no encontrado');
    error.status = 404;
    throw error;
  }

  if (participante.evento_id !== eventoId) {
    const error = new Error('Este QR no corresponde a este evento');
    error.status = 400;
    throw error;
  }

  return armarResultado(participante, eventoId);
}

/**
 * Igual que escanearQr, para quien no tiene el QR a mano.
 */
async function buscarPorDni(dni, eventoId, acreditadorId) {
  await exigirSesion(eventoId, acreditadorId);
  const participante = await participantesRepository.buscarPorDniEnEvento(dni, eventoId);
  if (!participante) {
    const error = new Error('No hay ningún participante con ese DNI');
    error.status = 404;
    throw error;
  }
  return armarResultado(participante, eventoId);
}

async function armarResultado(participante, eventoId) {
  // Desencriptar DNI para mostrar en la pantalla de acreditación
  let dniLegible = participante.dni;
  try { dniLegible = desencriptar(participante.dni); } catch { }

  const yaAcreditado = await acreditacionRepository.buscarCheckinPorParticipante(participante.id);

  // Si es responsable de un grupo, traemos los integrantes para acreditación grupal
  let grupo = null;
  // Si es responsable → ya tenés el bloque existente, agregá solicitudesPendientes
  if (participante.rol_grupo === 'responsable' && participante.grupo_id) {
    const grupoData = await gruposRepository.buscarPorId(participante.grupo_id);
    const integrantes = await gruposRepository.listarIntegrantes(participante.grupo_id);
    const solicitudes = await gruposRepository.listarSolicitudes(participante.grupo_id);

    const acreditadosIds = await acreditacionRepository.buscarCheckinsPorParticipantes(
      integrantes.map((i) => i.id)
    );

    const integrantesConEstado = integrantes.map((i) => ({
      id: i.id,
      nombre: i.nombre,
      apellido: i.apellido,
      es_mayor: i.es_mayor,
      estado_pago: i.estado_pago,
      acreditado: acreditadosIds.has(i.id),
    }));

    grupo = {
      id: grupoData.id,
      nombre: grupoData.nombre,
      solicitudesPendientes: solicitudes.length, // ← nuevo
      integrantes: integrantesConEstado,
    };
  }

  // Si es integrante → traer datos básicos del grupo
  if (['integrante', 'autoinscripto'].includes(participante.rol_grupo) && participante.grupo_id) {
    const grupoData = await gruposRepository.buscarPorId(participante.grupo_id);
    const referente = grupoData.responsable_id
      ? await participantesRepository.buscarPorId(grupoData.responsable_id)
      : null;
    grupo = {
      id: grupoData.id,
      nombre: grupoData.nombre,
      parroquia: grupoData.parroquia,
      localidad: grupoData.localidad,
      referente: referente?.activo
        ? { nombre: referente.nombre, apellido: referente.apellido, acreditado: referente.acreditado }
        : null,
    };
  }

  const evento = await eventosRepository.buscarPorId(eventoId);
  const esMenor = !participante.es_mayor;
  const requiereAutorizacion = Boolean(evento?.requiere_autorizacion_menores) && esMenor;
  const requiereCertificado = Boolean(evento?.config_certificado && evento.config_certificado !== 'no');
  const ficha = await db('ficha_medica').where({ participante_id: participante.id }).first();
  // Sin URLs de comprobantes: el endpoint es público y basta saber qué cuotas debe
  const cuotas = await pagosInscripcionService.listarCuotasPublico(participante.id);

  return {
    participante: {
      id: participante.id,
      nombre: participante.nombre,
      apellido: participante.apellido,
      dni: dniLegible,
      es_mayor: participante.es_mayor,
      estado_pago: participante.estado_pago,
      rol_grupo: participante.rol_grupo,
      acreditado: !!yaAcreditado,
      tiene_ficha_medica: !!ficha,
      tiene_autorizacion: !!participante.autorizacion_url,
      tiene_certificado: !!participante.certificado_url,
      autorizacion_pendiente: !participante.autorizacion_url && requiereAutorizacion,
      certificado_pendiente: !participante.certificado_url && requiereCertificado,
    },
    grupo, // null si no es referente
    cuotas,
  };
}

/**
 * Acredita un participante individual.
 * Si ya fue acreditado, devuelve un error claro (el UNIQUE de la DB también lo impide).
 */
async function acreditarIndividual(participanteId, acreditadorId, orgId, puntoAccesoId) {
  let eventoId = null;
  const resultado = await db.transaction(async (trx) => {
    const participante = await participantesRepository.buscarPorId(participanteId, trx);
    if (!participante) {
      const error = new Error('Participante no encontrado');
      error.status = 404;
      throw error;
    }

    const evento = await eventosRepository.buscarPorId(participante.evento_id, trx);
    if (eventoEstaCerrado(evento)) {
      const error = new Error('Las acreditaciones para este evento están cerradas');
      error.status = 409;
      throw error;
    }

    // Resolver orgId desde el participante si no viene del header
    const orgIdFinal = orgId ?? participante.org_id;
    eventoId = participante.evento_id;

    const yaAcreditado = await acreditacionRepository.buscarCheckinPorParticipante(
      participanteId,
      trx
    );
    if (yaAcreditado) {
      const error = new Error('Este participante ya fue acreditado');
      error.status = 409;
      throw error;
    }

    const checkin = await acreditacionRepository.crearCheckin(
      { orgId: orgIdFinal, participanteId, acreditadorId, puntoAccesoId },
      trx
    );

    const total = await acreditacionRepository.contarAcreditadosPorEvento(
      participante.evento_id,
      trx
    );

    emitirAEvento(participante.evento_id, EVENTOS_WS.CHECKIN_NUEVO, {
      tipo: 'individual',
      participanteId,
      nombre: participante.nombre,
      apellido: participante.apellido,
      nacimiento: participante.nacimiento,
      es_mayor: participante.es_mayor,
      estado_pago: participante.estado_pago,
      grupo_id: participante.grupo_id,
      momento: checkin.momento,
      totalAcreditados: total,
    });

    return checkin;
  });

  if (eventoId) invalidar(`evento:${eventoId}`);
  return resultado;
}

/**
 * Acredita varios participantes de un grupo en una sola operación (RN10).
 * El acreditador marca los que quiere acreditar y confirma de una vez.
 * Los que ya estaban acreditados se saltean sin error.
 */
async function acreditarGrupal(participanteIds, acreditadorId, orgId, puntoAccesoId, eventoId) {
  const resultado = await db.transaction(async (trx) => {
    let orgIdFinal = orgId;
    if (!orgIdFinal) {
      const evento = await eventosRepository.buscarPorId(eventoId, trx);
      if (!evento) {
        const error = new Error('Evento no encontrado');
        error.status = 404;
        throw error;
      }
      orgIdFinal = evento.org_id;
    }

    const evento = await eventosRepository.buscarPorId(eventoId, trx);
    if (eventoEstaCerrado(evento)) {
      const error = new Error('Las acreditaciones para este evento están cerradas');
      error.status = 409;
      throw error;
    }

    // Solo participantes de este evento: la cola offline manda ids en lote
    const participantes = (await participantesRepository.buscarPorIds(participanteIds, trx))
      .filter((p) => p.evento_id === eventoId);
    const participantesPorId = new Map(participantes.map((p) => [p.id, p]));
    const acreditadosIds = await acreditacionRepository.buscarCheckinsPorParticipantes(
      participanteIds,
      trx
    );

    const resultados = [];
    const aAcreditar = [];
    const enColaEnEsteLote = new Set();

    for (const participanteId of participanteIds) {
      const participante = participantesPorId.get(participanteId);
      if (!participante) {
        resultados.push({ participanteId, resultado: 'no_encontrado' });
        continue;
      }

      const participanteData = {
        id: participante.id,
        nombre: participante.nombre,
        apellido: participante.apellido,
        nacimiento: participante.nacimiento,
        es_mayor: participante.es_mayor,
        estado_pago: participante.estado_pago,
        rol_grupo: participante.rol_grupo,
        grupo_id: participante.grupo_id,
      };

      // Ya acreditado antes de este request, o ya encolado en este mismo
      // lote (participanteIds venía con el mismo id repetido)
      if (acreditadosIds.has(participanteId) || enColaEnEsteLote.has(participanteId)) {
        resultados.push({
          participanteId,
          resultado: 'ya_acreditado',
          participante: participanteData,
        });
        continue;
      }

      enColaEnEsteLote.add(participanteId);
      aAcreditar.push({ participanteId, participanteData });
      resultados.push({ participanteId, resultado: 'acreditado', participante: participanteData });
    }

    const checkinsCreados = await acreditacionRepository.crearCheckins(
      aAcreditar.map(({ participanteId }) => (
        { orgId: orgIdFinal, participanteId, acreditadorId, puntoAccesoId }
      )),
      trx
    );

    // El INSERT en batch devuelve las filas en el mismo orden en que se insertaron
    checkinsCreados.forEach((checkin, idx) => {
      const { participanteId } = aAcreditar[idx];
      const entrada = resultados.find((r) => r.participanteId === participanteId);
      entrada.checkin = checkin;
    });

    const total = await acreditacionRepository.contarAcreditadosPorEvento(eventoId, trx);
    const acreditadosData = resultados
      .filter((r) => r.resultado === 'acreditado')
      .map((r) => ({
        participanteId: r.participanteId,
        nombre: r.participante.nombre,
        apellido: r.participante.apellido,
        nacimiento: r.participante.nacimiento,
        es_mayor: r.participante.es_mayor,
        estado_pago: r.participante.estado_pago,
        grupo_id: r.participante.grupo_id,
      }));

    emitirAEvento(eventoId, EVENTOS_WS.CHECKIN_NUEVO, {
      tipo: 'grupal',
      acreditados: acreditadosData,
      cantidad: acreditadosData.length,
      totalAcreditados: total,
      momento: new Date(),
    });

    return resultados;
  });

  invalidar(`evento:${eventoId}`);
  return resultado;
}

/**
 * Copia mínima de los participantes del evento para acreditar sin señal.
 * Sin DNI ni ficha médica, y con el QR hasheado: el dispositivo solo
 * puede reconocer un QR que le muestren, no generarlo.
 * Del hash del DNI van solo 5 caracteres: alcanzan para buscar, pero
 * coinciden con ~100 DNI posibles (el hash entero se revierte por fuerza bruta).
 */
async function snapshotOffline(eventoId, acreditadorId) {
  await exigirSesion(eventoId, acreditadorId);

  const evento = await eventosRepository.buscarPorId(eventoId);
  const requiereCertificado = Boolean(evento?.config_certificado && evento.config_certificado !== 'no');

  const filas = await db('participante')
    .leftJoin('checkin', 'checkin.participante_id', 'participante.id')
    .where('participante.evento_id', eventoId)
    .select(
      'participante.id', 'participante.nombre', 'participante.apellido', 'participante.es_mayor',
      'participante.estado_pago', 'participante.rol_grupo', 'participante.grupo_id',
      'participante.estado_vinculo', 'participante.activo', 'participante.qr_personal', 'participante.dni_hash',
      'participante.autorizacion_url', 'participante.certificado_url',
      db.raw('(checkin.id IS NOT NULL) as acreditado')
    );

  const grupoIds = [...new Set(filas.map((f) => f.grupo_id).filter(Boolean))];
  const grupos = {};
  if (grupoIds.length) {
    const rows = await db('grupo').whereIn('id', grupoIds).select('id', 'nombre', 'localidad');
    for (const g of rows) grupos[g.id] = { nombre: g.nombre, localidad: g.localidad, solicitudes_pendientes: 0 };
  }

  const participantes = filas.map((p) => {
    // Misma regla que gruposRepository.listarIntegrantes
    const en_grupo = Boolean(p.activo) && (
      p.rol_grupo === 'responsable'
      || (p.rol_grupo === 'integrante' && p.estado_vinculo !== 'pendiente')
      || (p.rol_grupo === 'autoinscripto' && p.estado_vinculo === 'aceptado')
    );
    // Misma regla que gruposRepository.listarSolicitudes
    if (p.activo && grupos[p.grupo_id] && p.rol_grupo === 'autoinscripto' && p.estado_vinculo === 'pendiente') {
      grupos[p.grupo_id].solicitudes_pendientes += 1;
    }
    return {
      qr_hash: crypto.createHash('sha256').update(String(p.qr_personal)).digest('hex'),
      dni_hash5: p.activo && p.dni_hash ? p.dni_hash.slice(0, 5) : null,
      id: p.id,
      nombre: p.nombre,
      apellido: p.apellido,
      es_mayor: p.es_mayor,
      estado_pago: p.estado_pago,
      rol_grupo: p.rol_grupo,
      grupo_id: p.grupo_id,
      en_grupo,
      acreditado: Boolean(p.acreditado),
      autorizacion_pendiente: !p.autorizacion_url && Boolean(evento?.requiere_autorizacion_menores) && !p.es_mayor,
      certificado_pendiente: !p.certificado_url && requiereCertificado,
    };
  });

  return { participantes, grupos, generado_en: new Date() };
}

async function listarAcreditadores(eventoId, orgId) {
  return getOrSet(`evento:${eventoId}`, 'acreditadores', () => (
    acreditacionRepository.listarAcreditadores(eventoId, orgId)
  ));
}

module.exports = {
  crearSesion,
  escanearQr,
  buscarPorDni,
  acreditarIndividual,
  acreditarGrupal,
  snapshotOffline,
  listarAcreditadores
};