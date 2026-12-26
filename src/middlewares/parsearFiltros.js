// En multipart los arrays llegan como string JSON
function parsearFiltros(req, res, next) {
  for (const campo of ['filtros', 'grupoIds']) {
    if (typeof req.body[campo] !== 'string') continue;
    try {
      req.body[campo] = JSON.parse(req.body[campo]);
    } catch (error) {
      return res.status(400).json({
        error: {
          message: `El campo ${campo} debe ser un JSON válido`,
        },
      });
    }
  }
  next();
}

module.exports = parsearFiltros;