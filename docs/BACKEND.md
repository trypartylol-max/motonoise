# Conectar un modelo de OpenAI (después de la v1.0)

La v1.0 no llama a ningún modelo. El punto de conexión es `interpret()` en `js/interpret.js`.

1. Crear un backend propio (por ejemplo, una función serverless) con la clave de OpenAI en una variable secreta. **La clave nunca va en este repositorio ni en la web.**
2. Poner su URL HTTPS en `CONFIG.endpoint` y añadir ese dominio a `connect-src` en la CSP de `index.html`.
3. Actualizar el pie de `index.html`: las medidas saldrían del teléfono, el audio no.

El backend debe permitir por CORS solo `https://motonoise.dafhq.com`, limitar el número y tamaño de las peticiones, y validar entrada y salida. CORS no autentica: hace falta también un límite de gasto en OpenAI.

**Petición** (`POST`, JSON): lo que devuelve `buildReport()`: `version`, `vehicle`, `duration`, `quality`, `noise`, `context`. No contiene audio.

**Respuesta:**

```json
{
  "causes": [{ "id": "frenos", "title": "Frenos", "level": "indicios | posible | menos", "reasons": ["…"], "check": "…" }],
  "uncertainty": "…"
}
```

El modelo no debe dar porcentajes ni diagnósticos cerrados. Si el backend falla o la respuesta no cumple este formato, la app usa las reglas locales. Si el audio es insuficiente, no se llama al backend.
