# MotoNoise 1.0

Web para analizar en el iPhone un ruido agudo y repetitivo de una Hyosung Beaver 125 (2014): https://motonoise.dafhq.com

Sin cuentas, dependencias ni compilación. El audio no sale del teléfono.

| Archivo | Función |
| --- | --- |
| `js/audio.js` | Micrófono, importación, WAV |
| `js/analysis.js` | FFT, calidad, separación, intensidad, periodicidad |
| `js/interpret.js` | Posibles causas; punto de conexión para un modelo futuro |
| `js/text.js` | Textos y resumen para el mecánico |
| `docs/BACKEND.md` | Cómo conectar OpenAI con un backend seguro |

## Límites

- Probado con señales sintéticas, no validado con averías reales. No da diagnósticos ni porcentajes de precisión.
- Voces, bocinas u otras motos pueden confundirse con el ruido buscado.
- La medida de la rueda no está confirmada: se usa un rango típico de scooter (contorno de 1,25 a 1,65 m).
- Safari corta el micrófono si el iPhone se bloquea. Para eso: Notas de Voz e importar.

Pruebas: `npm test` · Local: `python3 -m http.server`
