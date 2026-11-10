# Especificación del Proyecto: Aplicación Web de Exámenes con Visor de Temario PDF

## 1. Visión General
Aplicación web desarrollada en **Angular** que permite realizar exámenes interactivos basados en un fichero de configuración JSON. La interfaz principal cuenta con una **vista dividida (split-screen)**:
- **Lado izquierdo**: Panel de preguntas, opciones de respuesta, navegación entre preguntas y botón de finalización/comprobación.
- **Lado derecho**: Visor de documentos PDF (temario) con capacidad de desplazamiento automatizado a páginas o referencias específicas.

---

## 2. Requisitos y Funcionalidades Clave

1. **Estructura basada en JSON**:
   - Cada examen se define mediante un fichero `.json` que incluye metadatos, lista de preguntas, opciones, respuesta correcta, y una referencia clara al temario (ej: número de página del PDF o ID de sección).
2. **Interfaz Dividida (Split Screen)**:
   - Panel de preguntas interactivo y visor PDF integrado (usando `pdfjs-dist` o iframe/embed para renderizar el PDF local o remoto).
3. **Corrección y Referencias Cruzadas al Temario**:
   - Al finalizar el examen y pulsar "Comprobar resultados", se muestran los aciertos/fallos.
   - Junto a cada pregunta o resultado, se incluye un botón de "Ver en temario" que desplaza automáticamente el visor PDF a la página exacta de la referencia.
4. **Generación del JSON vía IA**:
   - Pipeline o plantilla para generar nuevos ficheros `.json` de examen a partir de un PDF de temario y exámenes anteriores usando IA.
5. **Enfoque por Pequeños Pasos (Fase 1)**:
   - Construir primero la aplicación web en Angular utilizando datos mock para validar la interfaz, la navegación, la vista dividida y el salto de páginas en el PDF.

---

## 3. Esquema del Fichero JSON de Configuración (`exam-config.json`)

```json
{
  "examId": "exam-001",
  "title": "Examen de Prueba - Tema 1",
  "pdfUrl": "/assets/temario-tema1.pdf",
  "questions": [
    {
      "id": 1,
      "question": "¿Cuál es la definición principal del concepto X según el temario?",
      "options": [
        "Opción A: Definición incorrecta o incompleta.",
        "Opción B: Definición correcta descrita en el documento.",
        "Opción C: Otra alternativa plausible pero falsa.",
        "Opción D: Ninguna de las anteriores."
      ],
      "correctAnswer": 1,
      "pdfReference": {
        "page": 14,
        "label": "Página 14, Sección 2.1"
      },
      "explanation": "La respuesta B es correcta porque en la página 14 se detalla..."
    },
    {
      "id": 2,
      "question": "¿Qué componente se encarga de gestionar el proceso Y?",
      "options": [
        "Componente Alfa",
        "Componente Beta",
        "Componente Gamma",
        "Componente Delta"
      ],
      "correctAnswer": 2,
      "pdfReference": {
        "page": 22,
        "label": "Página 22, Figura 4"
      },
      "explanation": "El componente Gamma está especificado en la página 22."
    }
  ]
}
```

---

## 4. Plan de Desarrollo por Fases

### **Fase 1: Aplicación Angular con Datos Mock (Actual)**
- Crear estructura básica de Angular (Standalone components o módulos).
- Componente de cabecera con título del examen.
- Layout de dos columnas (Flexbox / Grid):
  - Izquierda: Cuestionario interactivo (pregunta actual, selección de respuestas, indicador de progreso, botón siguiente/anterior, botón "Comprobar").
  - Derecha: Visor de PDF integrado (ej. usando `pdfjs-dist` o un visor web estándar compatible) capaz de saltar a una página concreta mediante método programático.
- Estado de revisión: Tras comprobar, mostrar resultados y botones de salto directo al PDF.

### **Fase 2: Integración de Ficheros JSON Dinámicos**
- Permitir cargar distintos ficheros JSON de examen (selector de exámenes o carga de ficheros locales).

### **Fase 3: Generación Automática vía IA y Temario**
- Crear scripts o prompt estructurado para procesar PDFs de temario y exámenes anteriores y generar el JSON válido.
