# Documento de Arquitectura y Especificación Técnica: Aplicación Web de Exámenes Interactivos con Visor PDF

## 1. Resumen Ejecutivo y Visión del Producto
Aplicación web cliente (Single Page Application - SPA) construida en **Angular**, diseñada para la realización de exámenes interactivos sincronizados con un temario en formato PDF. Permite al usuario estudiar mediante una interfaz de pantalla dividida (split-screen), comprobar resultados al finalizar, y navegar directamente desde cada pregunta o respuesta fallida/acertada a la página exacta del documento PDF de referencia. Asimismo, incluye un módulo para la generación automatizada de cuestionarios `.json` mediante Inteligencia Artificial a partir de temarios y exámenes previos.

---

## 2. Arquitectura del Sistema

```
 ┌───────────────────────────────────────────────────────────────┐
 ┌───────────────────────── Frontend (Angular SPA) ──────────────┐
 │                                                               │
 │  ┌─────────────────────────┐     ┌─────────────────────────┐  │
 │  │    Panel de Preguntas   │     │    Visor PDF (PDF.js)   │  │
 │  │    (Navegación / Test)  │◄───►│    (Salto por Página)   │  │
 │  └─────────────────────────┘     └─────────────────────────┘  │
 │               ▲                                               │
 │               └─────────────── Carga del JSON ───┐            │
 └──────────────────────────────────────────────────┼────────────┘
                                                    │
                                                    ▼
 ┌───────────────────────────────────────────────────────────────┐
 ┌────────────────── Capa de Datos y Recursos ───────────────────┐
 │                                                               │
 │  • exam-config.json (Estructura de preguntas y referencias)   │
 │  • temario.pdf (Documento de estudio oficial)                 │
 └───────────────────────────────────────────────────────────────┘
```

### 2.1 Componentes Principales
1. **Módulo de Carga y Estado (`ExamStateService`)**:
   - Gestiona el JSON de configuración del examen.
   - Mantiene el estado activo del usuario (respuestas seleccionadas, temporizador, puntuación, modo revisión).
2. **Panel de Cuestionario (Lado Izquierdo)**:
   - Renderiza las preguntas de manera paginada o en lista vertical con scroll.
   - Permite marcar opciones y evalúa el examen al pulsar "Comprobar resultados".
   - Ofrece botones de acción rápida para saltar a la referencia en el PDF.
3. **Visor de PDF Integrado (Lado Derecho)**:
   - Implementado mediante **PDF.js** (`pdfjs-dist`) embebido en un componente Angular.
   - Expone un método público `goToPage(pageNumber: number)` que actualiza la vista del visor de forma fluida.
4. **Módulo de Generación AI (Herramienta de Autoría Externa / Script)**:
   - Proceso offline o script en Python / Node.js que procesa el PDF del temario y exámenes anteriores mediante LLM para estructurar el JSON según el esquema acordado.

---

## 3. Detalles Técnicos

### 3.1 Stack Tecnológico Propuesto
- **Framework Frontend**: Angular (versión moderna con componentes Standalone, TypeScript estricto).
- **Estilos / UI**: Tailwind CSS (para un diseño limpio, responsivo y de dos columnas fluido).
- **Visor PDF**: `pdfjs-dist` (librería oficial de Mozilla adaptada a JavaScript/Angular para renderizado en canvas/SVG y control absoluto por código de la página activa).
- **Formato de Datos**: JSON estricto validado por esquema.

### 3.2 Estructura del Fichero JSON de Configuración
```json
{
  "examId": "string",
  "title": "string",
  "pdfUrl": "string",
  "questions": [
    {
      "id": number,
      "question": "string",
      "options": ["string"],
      "correctAnswer": number,
      "pdfReference": {
        "page": number,
        "label": "string"
      },
      "explanation": "string"
    }
  ]
}
```

---

## 4. Paso a Paso del Desarrollo (Roadmap)

1. **Fase 1: Configuración del Entorno y Mock Data**
   - Inicializar el workspace de Angular.
   - Crear el modelo de datos (`exam.model.ts`).
   - Crear un fichero JSON mock con 2-3 preguntas y apuntar a un PDF de prueba accesible por URL o local.
2. **Fase 2: Maquetación de la Interfaz Split-Screen**
   - Diseñar el layout con Tailwind CSS (50% ancho izquierdo para preguntas, 50% ancho derecho para el visor PDF).
   - Implementar la navegación básica de preguntas (Siguiente / Anterior / Selector de número).
3. **Fase 3: Integración del Visor PDF (`PDF.js`)**
   - Integrar el visor en el panel derecho.
   - Conectar el evento de cambio de página o el método de salto programático (`goToPage`).
4. **Fase 4: Lógica de Examen y Corrección**
   - Implementar la selección de respuestas y el almacenamiento del estado del usuario.
   - Añadir el botón "Comprobar Resultados" y la vista de resumen (aciertos, fallos).
   - Vincular cada pregunta/resultado con el salto automático a la página del PDF correspondiente.
5. **Fase 5: Módulo de Generación de Cuestionarios por IA**
   - Diseñar el flujo en Python/Node.js donde se extrae texto del PDF del temario y se le pide a un LLM estructurar el JSON con las referencias de página exactas.

---

## 5. Limitaciones e Imposibilidades Técnicas

1. **Precisión de las Referencias de Página del PDF**:
   - *Imposibilidad*: Las IA a veces alucinan el número de página exacto o el texto cambia si se remaqueta el PDF.
   - *Mitigación*: Se debe incluir en el prompt del generador IA la obligación de verificar las páginas mediante búsqueda de texto o validación humana posterior.
2. **Restricciones de CORS en PDFs Remotos**:
   - Si el fichero PDF está alojado en un dominio externo sin cabeceras CORS permisivas, `PDF.js` fallará al cargarlo.
   - *Solución*: Servir el PDF desde el mismo servidor estático de la aplicación Angular (carpeta `assets/`).
3. **Rendimiento con PDFs Muy Extensos**:
   - Temarios de 500+ páginas pueden ralentizar la carga inicial de `PDF.js` en navegadores móviles o equipos con recursos limitados.
   - *Mitigación*: Utilizar carga diferida (lazy loading) de páginas en PDF.js o fragmentar los temarios por temas.
4. **Dispositivos Móviles y Pantalla Dividida**:
   - En pantallas pequeñas (smartphones), una interfaz de 50/50 split-screen es impracticable.
   - *Mitigación*: Implementar un diseño adaptable (Responsive) donde el usuario pueda alternar mediante pestañas entre "Preguntas" y "Temario PDF".

---

## 6. Estrategia de Despliegue

- **Frontend Angular**:
  - Compilación estática (`ng build --configuration production`).
  - Alojamiento económico y de alta velocidad en servicios de hosting estático como **GitHub Pages, Vercel, Netlify**, o en un servidor local/Docker mediante Nginx (ideal para entornos domésticos o de red local como Nextcloud / servidores propios).
- **Gestión de Ficheros JSON y PDFs**:
  - Almacenados en la misma carpeta de assets de la aplicación o servidos desde un directorio público estático accesible por la SPA.
