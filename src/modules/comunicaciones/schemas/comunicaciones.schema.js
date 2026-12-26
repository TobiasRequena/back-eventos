const { z } = require('zod');

const enviarComunicacionSchema = z.object({
  params: z.object({
    eventoId: z.string().uuid(),
  }),
  body: z.object({
    asunto: z.string().min(1).max(200),
    mensaje: z.string().min(1),
    destinatarios: z.enum(['inscriptos', 'acreditados', 'referentes', 'grupos', 'grupos_trabajo']),
    filtros: z.array(z.object({
      campo_form_id: z.string().uuid(),
      valor: z.string(),
    })).optional(),
    // ids de `grupo` o de `grupo_trabajo` según destinatarios
    grupoIds: z.array(z.string().uuid()).optional(),
  }).refine(
    (b) => !['grupos', 'grupos_trabajo'].includes(b.destinatarios) || b.grupoIds?.length > 0,
    { message: 'Elegí al menos un grupo', path: ['grupoIds'] }
  ),
});

const listarComunicacionesSchema = z.object({
  params: z.object({
    eventoId: z.string().uuid(),
  }),
});

const notificarAusentesSchema = z.object({
  params: z.object({
    eventoId: z.string().uuid(),
  }),
  body: z.object({
    participanteIds: z.array(z.string().uuid()).min(1, 'Debe incluir al menos un participante'),
    mensaje: z.string().min(1, 'El mensaje es obligatorio').max(2000),
  }),
});

module.exports = { enviarComunicacionSchema, listarComunicacionesSchema, notificarAusentesSchema };