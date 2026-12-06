/* =====================================================================
   Colaboraciones comerciales (previsto, vacío por ahora)
   ---------------------------------------------------------------------
   Un fabricante, distribuidor o instalador podrá tener su propia versión
   del comparador: /ingenieria/solar-orientacion.html?socio=<id>

   Reglas (las mismas para todos):
   - Los equipos se describen con su ficha técnica pública y enlazada.
   - El método de cálculo es el de Techqualtium y no cambia por colaborador.
   - La página muestra siempre un aviso visible de «Colaboración comercial».
   - Cada configuración parte de un caso real (ciudad, potencia, tejado).

   Ejemplo de entrada:
   ejemplo: {
     nombre: "Instalaciones Ejemplo S.L.",
     web: "https://…",
     caso: { ciudad: "Valencia", kwp: 4.4, a: "sur-30", b: "eo-15", cons: 4200, perfil: "casa" },
     equipos: [
       { tipo: "panel", modelo: "…", potencia_W: 440, ficha: "https://…/ficha.pdf" }
     ]
   }
   ===================================================================== */
const COLABORADORES = {};
