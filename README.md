# scraper-challenge

Scraper en TypeScript (sin automatización de navegador — sólo `axios` + parsing
por expresiones regulares/HTML) para la **Consulta Pública** del PJE del
Tribunal Regional Federal da 5ª Região:

https://pje.trf5.jus.br/pjeconsulta/ConsultaPublica/listView.seam

Navega todos los resultados de una búsqueda, extrae los datos de cada proceso
y descarga los PDFs asociados, con reintentos y backoff exponencial ante
errores 429.

## Por qué este sitio exige un paso manual (captcha)

A diferencia de otros portales de "consulta pública", este PJE exige resolver
un **captcha numérico** antes de cualquier búsqueda (campo obligatorio del
formulario) y corre Akamai Bot Manager. Resolver el captcha automáticamente
(OCR/bypass) es circunvención de una medida anti-bot explícita y queda fuera
del alcance de este proyecto. En su lugar, el scraper:

1. Descarga la imagen del captcha a disco.
2. Pausa la ejecución y la pide por consola (`src/captcha.ts`).
3. Con el texto resuelto, hace **todo lo demás por HTTP puro**: búsqueda,
   paginación (decenas de miles de páginas) y descarga de PDFs, sin volver a
   pedir el captcha (la paginación no lo exige).

El captcha es *pluggable*: `CaptchaSolver` es sólo `(imagePath) => Promise<string>`,
así que se puede reemplazar el resolvedor manual por uno propio (servicio de
terceros, modelo propio, etc.) sin tocar el resto del código.

## Cómo funciona (ingeniería inversa del sitio)

El sitio es una aplicación JSF 1.2 / RichFaces 3.3.3 (`a4j`). El botón
"Pesquisar" es un `<input type="button">` que sólo funciona vía
`A4J.AJAX.Submit` (JavaScript) — no hay un submit HTML normal. El scraper
replica exactamente los parámetros que ese script agrega a la petición
(`AJAXREQUEST=_viewRoot`, el par `consultaPublicaForm:pesq`, etc.) para poder
hacer la búsqueda con una petición `POST` común y silvestre.

- **Búsqueda**: `POST /pjeconsulta/ConsultaPublica/listView.seam` con
  `AJAXREQUEST=_viewRoot` (`src/search.ts`).
- **Paginación**: los resultados usan un slider (`rich:inputNumberSlider`) de
  hasta ~27.000 páginas (15 procesos por página). Cambiar de página es otro
  `POST` a la misma URL, sin necesidad de repetir el captcha.
- **Detalle del proceso**: `GET .../DetalheProcessoConsultaPublica/listView.seam?signedIdProcessoTrf=...`
  (URL firmada que ya viene en los resultados de la búsqueda).
- **PDF del proceso ("Comprovante")**: `GET .../reportPDF.seam?idProcessoTrf=...`
  → redirige a `seam/docstore/document.seam?...` que sirve un PDF real
  (`application/pdf`) con el resumen del proceso y toda su movimentação.
- **Documentos individuales del expediente** (petições, certidões, decisões):
  se sirven en `documentoSemLoginHTML.seam?idProcessoDocumento=...` como una
  página HTML. Según el tipo de documento:
  - Si es un documento escaneado, cada página viene embebida como imagen
    (JPEG o PNG) en base64 dentro del HTML.
  - Si es un documento nativo del sistema (certidão/decisão redactada
    directamente en el PJE), no hay imagen: el contenido es HTML/texto.

  En ambos casos el scraper reconstruye un PDF real con
  [`pdf-lib`](https://github.com/Hopding/pdf-lib): o bien incrusta las
  imágenes página por página, o bien renderiza el texto extraído.

- **Encoding**: el sitio usa `ISO-8859-1` en las páginas normales y `UTF-8` en
  las respuestas AJAX — `src/encoding.ts` decodifica según el `Content-Type`
  real de cada respuesta en vez de asumir uno fijo.

## Manejo de errores 429

`src/httpClient.ts` expone `requestWithBackoff`, usado en toda descarga de
PDF (`src/pdf.ts`):

- Reintenta hasta 5 veces (configurable) ante un `429`.
- Backoff exponencial (1s, 2s, 4s, 8s, 16s) + jitter, respetando el header
  `Retry-After` si el servidor lo envía.
- Si se agotan los reintentos, el documento se registra en `output/failed.json`
  (con proceso, destino y motivo) y el scraper continúa con el siguiente,
  sin abortar la corrida completa.
- `npm run retry` vuelve a intentar únicamente los ítems fallidos.

## Instalación

Requiere Node.js 18+ y [pnpm](https://pnpm.io/) (recomendado; también
funciona con `npm`).

```bash
pnpm install
# o: npm install
```

> Este proyecto trae `.npmrc` con `minimum-release-age=1440` como defensa
> básica ante ataques a la cadena de suministro de npm (paquetes recién
> publicados no se instalan hasta pasadas 24h). Si usas `npm` en vez de
> `pnpm`, considera además `npm config set ignore-scripts true`.

## Uso

### Scraping

```bash
pnpm run scrape -- --nomeParte=a --maxPages=3 --maxProcesses=20 --downloadDocumentos --delayMs=700
```

Al arrancar, el scraper:

1. Descarga la imagen del captcha en `output/captchas/` e imprime la ruta.
2. Abre esa imagen (con cualquier visor) y escribe el texto en la consola
   cuando se te pida.
3. Ejecuta la búsqueda y navega las páginas solicitadas, descargando el
   comprobante PDF de cada proceso en `output/pdfs/<numero-proceso>/comprovante.pdf`,
   y (si se pasa `--downloadDocumentos`) cada documento del expediente en
   `output/pdfs/<numero-proceso>/NNN_titulo.pdf`.

Parámetros disponibles:

| Flag | Descripción | Default |
|---|---|---|
| `--nomeParte=<texto>` | Filtra por nombre de parte | `a` (si no se pasa ningún filtro) |
| `--nomeParteAdvogado=<texto>` | Filtra por nombre de abogado | — |
| `--numeroProcesso=<numero>` | Busca un proceso puntual (formato `NNNNNNN-DD.AAAA.J.TR.OOOO`) | — |
| `--numeroCPFCNPJ=<numero>` | Filtra por CPF/CNPJ | — |
| `--maxPages=<n>` | Máximo de páginas de resultados a recorrer (15 procesos/página) | `1` |
| `--maxProcesses=<n>` | Corta la corrida tras N procesos (útil para demos) | sin límite |
| `--downloadDocumentos` | Además del comprobante, descarga cada documento del expediente | desactivado |
| `--delayMs=<ms>` | Pausa entre requests (buenas prácticas / evitar 429) | `700` |
| `--outDir=<ruta>` | Carpeta de salida | `./output` |

No es necesario descargar todo en una sola corrida: con `--maxPages` y
`--maxProcesses` se puede demostrar el funcionamiento en una muestra pequeña;
quitando esos límites (o subiéndolos) el scraper recorre la totalidad de los
resultados (decenas de miles de páginas) hasta terminar.

### Reintentar descargas fallidas

```bash
pnpm run retry -- --delayMs=1000
```

Lee `output/failed.json`, reintenta cada descarga y deja en el mismo archivo
sólo lo que siga fallando.

## Salida

```
output/
  procesos.jsonl        # un JSON por línea con los metadatos de cada proceso
  failed.json           # descargas de PDF que fallaron (para reintentar)
  captchas/              # imágenes de captcha descargadas
  pdfs/
    <numero-proceso>/
      comprovante.pdf
      001_<titulo-documento>.pdf
      002_<titulo-documento>.pdf
      ...
```

## Estructura del proyecto

```
src/
  httpClient.ts     # cliente axios con cookie jar + backoff 429
  captcha.ts        # descarga y resolución (manual/pluggable) del captcha
  search.ts         # búsqueda AJAX (JSF/RichFaces) + parsing de resultados y paginación
  processDetail.ts  # detalle del proceso + lista de documentos del expediente
  encoding.ts        # decodificación ISO-8859-1 / UTF-8 según Content-Type
  htmlText.ts        # entidades HTML -> texto, HTML -> texto plano
  pdf.ts             # descarga de comprobante + reconstrucción de PDFs por documento
  scraper.ts         # orquestación: búsqueda, paginación, descargas, reintentos
  fsUtils.ts         # utilidades de filesystem (sanitizar nombres, JSON, etc.)
  index.ts           # CLI (`scrape` / `retry`)
```

## Limitaciones conocidas

- El captcha se resuelve manualmente por diseño (ver arriba). El punto de
  extensión `CaptchaSolver` permite conectar un resolvedor automático propio.
- La sesión (`JSESSIONID`) puede expirar tras mucha inactividad; si eso
  ocurre a mitad de una corrida larga, hay que reiniciar el comando (los
  procesos ya descargados no se repiten porque `output/pdfs/` sólo crece).
