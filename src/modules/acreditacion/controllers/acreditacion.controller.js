const acreditacionService = require('../services/acreditacion.service');

async function crearSesion(req, res, next) {
  try {
    // req.orgId puede ser undefined si viene sin auth
    const sesion = await acreditacionService.crearSesion(req.orgId ?? null, req.body);
    res.status(201).json({ sesion });
  } catch (error) {
    next(error);
  }
}

/**
 * GET /api/v1/acreditacion/escanear?qr=:qrPersonal&eventoId=:eventoId
 * GET /api/v1/acreditacion/escanear?dni=:dni&eventoId=:eventoId&acreditadorId=:acreditadorId
 * Público — el acreditador no tiene cuenta, solo tiene la sesión.
 * Por DNI se exige esa sesión: un DNI se adivina, un QR no.
 */
async function escanearQr(req, res, next) {
  try {
    const { qr, dni, eventoId, acreditadorId } = req.query;
    if (!eventoId || !(qr || (dni && acreditadorId))) {
      return res.status(400).json({ error: { message: 'Falta eventoId, y qr o dni con acreditadorId' } });
    }
    const resultado = qr
      ? await acreditacionService.escanearQr(qr, eventoId)
      : await acreditacionService.buscarPorDni(dni, eventoId, acreditadorId);
    res.status(200).json(resultado);
  } catch (error) {
    next(error);
  }
}

async function acreditarIndividual(req, res, next) {
  try {
    const { participanteId, acreditadorId, puntoAccesoId } = req.body;
    const checkin = await acreditacionService.acreditarIndividual(
      participanteId,
      acreditadorId,
      req.orgId,
      puntoAccesoId
    );
    res.status(201).json({ checkin });
  } catch (error) {
    next(error);
  }
}

async function acreditarGrupal(req, res, next) {
  try {
    const { participanteIds, acreditadorId, puntoAccesoId, eventoId } = req.body;
    const resultados = await acreditacionService.acreditarGrupal(
      participanteIds,
      acreditadorId,
      req.orgId,
      puntoAccesoId,
      eventoId
    );
    res.status(200).json({ resultados });
  } catch (error) {
    next(error);
  }
}

/**
 * GET /api/v1/acreditacion/snapshot?eventoId=&acreditadorId=
 * Público, pero exige una sesión de acreditador de ese evento.
 */
async function snapshotOffline(req, res, next) {
  try {
    const { eventoId, acreditadorId } = req.query;
    if (!eventoId || !acreditadorId) {
      return res.status(400).json({ error: { message: 'Falta eventoId o acreditadorId' } });
    }
    res.status(200).json(await acreditacionService.snapshotOffline(eventoId, acreditadorId));
  } catch (error) {
    next(error);
  }
}

async function listarAcreditadores(req, res, next) {
  try {
    const { eventoId } = req.query;
    const acreditadores = await acreditacionService.listarAcreditadores(eventoId, req.orgId);
    res.status(200).json({ acreditadores });
  } catch (error) { next(error); }
}

module.exports = { crearSesion, escanearQr, acreditarIndividual, acreditarGrupal, snapshotOffline, listarAcreditadores };