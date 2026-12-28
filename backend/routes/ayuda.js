// Apartado "Ayuda" (requiere sesion). Las guias en si se incorporan al
// frontend en el build (guias/*.md); aqui solo vive el dato que NO puede ir
// en el repositorio publico: el contacto del equipo administrador, que se
// define en el .env del servidor.
const router = require("express").Router();
const { cleanText } = require("../lib/helpers");

router.get("/ayuda/contacto", (_req, res) => {
    res.json({ contacto: cleanText(process.env.CONTACTO_SOPORTE) });
});

module.exports = router;
