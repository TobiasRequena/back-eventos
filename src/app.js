const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');

const errorHandler = require('./middlewares/errorHandler');
const { limiterGlobal } = require('./middlewares/rateLimit');

const {
  routerBloquesAnidado,
  routerTalleresEnBloque,
  routerBloquesPlano,
  routerTalleresPlano,
  routerTalleresAnidado
} = require('./modules/talleres/routes/talleres.routes');
const routerOrganizaciones = require('./modules/organizaciones/routes/organizaciones.routes');
const routerEventos = require('./modules/eventos/routes/eventos.routes');
const routerAuth = require('./modules/auth/routes/auth.routes');
const routerArchivos = require('./modules/archivos/routes/archivos.routes');
const {
  routerAnidado: participantesAnidado,
  routerPublico: participantesPublico,
  routerPlano: participantesPlano,
  routerMixto: participantesMixto,
} = require('./modules/participantes/routes/participantes.routes');
const {
  routerPublico: gruposPublico,
  routerAnidado: gruposAnidado,
  routerPlano: gruposPlano,
  routerPanel: gruposPanel,
} = require('./modules/grupos/routes/grupos.routes');
const routerFormularios = require('./modules/formularios/routes/formularios.routes');
const routerZonasCosto = require('./modules/zonasCosto/routes/zonasCosto.routes');
const routerPlanesPago = require('./modules/planesPago/routes/planesPago.routes');
const {
  routerPublico: acreditacionPublico,
  routerProtegido: acreditacionProtegido,
  routerAcciones: acreditacionAcciones,
  routerAdmin: acreditacionAdmin
} = require('./modules/acreditacion/routes/acreditacion.routes');
const routerPagos = require('./modules/pagos/routes/pagos.routes');
const routerGruposTrabajo = require('./modules/gruposTrabajo/routes/gruposTrabajo.routes');
const routerSoporte = require('./modules/soporte/routes/soporte.routes');
const routerAdmin = require('./modules/admin/routes/admin.routes');
const routerComunicaciones = require('./modules/comunicaciones/routes/comunicaciones.routes');
const { routerPublico: landingPublico, routerGaleria: landingGaleria } = require('./modules/landing/routes/landing.routes');

const allowedOrigins = [
  process.env.FRONTEND_URL,
  process.env.FRONTEND_URL_PRUEBA,
  'http://localhost:5173',
].filter(Boolean);

const app = express();

// Render pone 1 proxy delante: confiar en él para que req.ip sea la IP real del cliente
app.set('trust proxy', 1);

// Middlewares globales
app.use(helmet());
app.use(
  cors({
    origin(origin, callback) {
      // Permite requests sin Origin (Postman, curl, etc.)
      if (!origin) return callback(null, true);

      if (allowedOrigins.includes(origin)) {
        return callback(null, true);
      }

      return callback(new Error(`CORS no permitido para: ${origin}`));
    },
  })
);
app.use(morgan(process.env.NODE_ENV === 'development' ? 'dev' : 'combined'));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(limiterGlobal);

// Healthcheck — útil para verificar que el server y Railway responden
app.get('/api/v1/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Acá van montándose las rutas de cada módulo a medida que las construyamos:
// Auth
app.use('/api/v1/auth', routerAuth);

// Organizaciones
app.use('/api/v1/organizaciones', routerOrganizaciones);

// Eventos: CRUD + stats + búsqueda por código
app.use('/api/v1/eventos', routerEventos);

// Talleres: bloques anidados en evento, talleres en bloque, CRUD plano
app.use('/api/v1/eventos', routerBloquesAnidado);
app.use('/api/v1/bloques-taller', routerTalleresEnBloque);
app.use('/api/v1/bloques-taller', routerBloquesPlano);
app.use('/api/v1/talleres', routerTalleresPlano);
app.use('/api/v1/eventos', routerTalleresAnidado);

// Archivos
app.use('/api/v1/archivos', routerArchivos);

// Participantes
app.use('/api/v1/participantes', participantesPublico);
app.use('/api/v1/participantes', participantesMixto);  // ← antes que plano
app.use('/api/v1/eventos', participantesAnidado);
app.use('/api/v1/participantes', participantesPlano);

// Grupos
app.use('/api/v1/grupos', gruposPublico);
app.use('/api/v1/grupos', gruposPanel);  // ← panel ANTES que plano
app.use('/api/v1/eventos', gruposAnidado);
app.use('/api/v1/grupos', gruposPlano);  // ← plano al final

// Formularios
app.use('/api/v1/eventos', routerFormularios);

// Zonas de costo
app.use('/api/v1/eventos', routerZonasCosto);

// Planes de pago en cuotas
app.use('/api/v1/eventos', routerPlanesPago);

// Acreditación
app.use('/api/v1/acreditacion', acreditacionPublico);
app.use('/api/v1/acreditacion', acreditacionAcciones);
app.use('/api/v1/acreditacion', acreditacionAdmin);

// Pagos
app.use('/api/v1/pagos', routerPagos);

//Grupos de Trabajo
app.use('/api/v1/eventos/:eventoId/esquemas-grupos-trabajo', routerGruposTrabajo);

//Soporte
app.use('/api/v1/soporte', routerSoporte);

//Asistente IA para armar eventos (Tali). Apagado salvo TALI_ACTIVO=true: el require crea el cliente de Anthropic y sin ANTHROPIC_API_KEY falla
if (process.env.TALI_ACTIVO === 'true') {
  app.use('/api/v1/asistente', require('./modules/asistente/routes/asistente.routes'));
}

//Admin
app.use('/api/v1/admin', routerAdmin);

//Landing: datos públicos de la página principal y galería de fotos de cada evento
app.use('/api/v1/landing', landingPublico);
app.use('/api/v1/eventos', landingGaleria);

//Comunicaciones
app.use('/api/v1/eventos/:eventoId/comunicaciones', routerComunicaciones);

// 404 para rutas no encontradas
app.use((req, res) => {
  res.status(404).json({ error: { message: 'Recurso no encontrado' } });
});

// Manejo de errores (siempre al final)
app.use(errorHandler);

module.exports = app;