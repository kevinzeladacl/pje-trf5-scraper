import * as path from "path";
import { AxiosInstance } from "axios";
import { createHttpClient } from "./httpClient";
import { CaptchaSolver, manualCaptchaSolver, solveCaptcha } from "./captcha";
import { loadSearchPage, submitSearch, goToPage } from "./search";
import { fetchProcessDetail, parseDocumentos } from "./processDetail";
import { downloadDocumentoAsPdf, downloadReportPdf } from "./pdf";
import { appendJsonLine, ensureDir, readJsonSafe, sanitizeFilename, writeJson } from "./fsUtils";
import { log, sleep } from "./log";
import { FailedItem, ProcessoResumo, SearchCriteria, SearchResult } from "./types";

export interface ScrapeOptions {
  criteria: SearchCriteria;
  maxPages: number;
  maxProcesses?: number;
  downloadDocumentos: boolean;
  delayMs: number;
  outDir: string;
  captchaSolver?: CaptchaSolver;
  captchaRetries?: number;
}

function outputPaths(outDir: string) {
  return {
    root: outDir,
    pdfs: path.join(outDir, "pdfs"),
    captchas: path.join(outDir, "captchas"),
    processosJsonl: path.join(outDir, "procesos.jsonl"),
    failedJson: path.join(outDir, "failed.json"),
  };
}

/**
 * Resuelve el captcha y envía la búsqueda. Si el sitio responde "Resposta
 * incorreta." (captcha mal leído), pide una imagen nueva y reintenta hasta
 * `retries` veces antes de abandonar.
 */
async function searchWithCaptchaRetry(
  client: AxiosInstance,
  criteria: SearchCriteria,
  paths: ReturnType<typeof outputPaths>,
  solver: CaptchaSolver,
  retries: number
): Promise<{ viewState: string; result: SearchResult }> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= retries; attempt++) {
    const { viewState, captchaSrc } = await loadSearchPage(client);
    try {
      const captchaText = await solveCaptcha(client, captchaSrc, paths.captchas, solver);
      const result = await submitSearch(client, criteria, captchaText, viewState);
      return { viewState, result };
    } catch (err) {
      lastError = err;
      log.warn(`Intento de búsqueda ${attempt}/${retries} fallido: ${(err as Error).message}`);
    }
  }
  throw lastError instanceof Error ? lastError : new Error("No se pudo completar la búsqueda");
}

function recordFailure(paths: ReturnType<typeof outputPaths>, item: Omit<FailedItem, "timestamp">) {
  const failed = readJsonSafe<FailedItem[]>(paths.failedJson, []);
  failed.push({ ...item, timestamp: new Date().toISOString() });
  writeJson(paths.failedJson, failed);
}

async function downloadPdfsForProcesso(
  client: AxiosInstance,
  processo: ProcessoResumo,
  paths: ReturnType<typeof outputPaths>,
  downloadDocumentos: boolean,
  delayMs: number
): Promise<void> {
  const processoDir = path.join(paths.pdfs, sanitizeFilename(processo.numeroProcesso));
  ensureDir(processoDir);

  if (processo.idProcessoTrf) {
    const dest = path.join(processoDir, "comprovante.pdf");
    try {
      await downloadReportPdf(client, processo.idProcessoTrf, dest);
      log.info(`Comprovante descargado: ${dest}`);
    } catch (err) {
      log.error(`Fallo al descargar comprovante de ${processo.numeroProcesso}: ${(err as Error).message}`);
      recordFailure(paths, {
        tipo: "pdf-comprovante",
        idProcessoTrf: processo.idProcessoTrf,
        numeroProcesso: processo.numeroProcesso,
        destino: dest,
        motivo: (err as Error).message,
        intentos: 1,
      });
    }
    await sleep(delayMs);
  }

  if (!downloadDocumentos || !processo.signedIdProcessoTrf) return;

  try {
    const detailHtml = await fetchProcessDetail(client, processo.signedIdProcessoTrf);
    const documentos = parseDocumentos(detailHtml);
    for (const [index, doc] of documentos.entries()) {
      const dest = path.join(
        processoDir,
        `${String(index + 1).padStart(3, "0")}_${sanitizeFilename(doc.titulo)}.pdf`
      );
      try {
        await downloadDocumentoAsPdf(client, doc.idProcessoDocumento, dest);
        log.info(`Documento descargado: ${dest}`);
      } catch (err) {
        log.error(`Fallo al descargar documento ${doc.idProcessoDocumento}: ${(err as Error).message}`);
        recordFailure(paths, {
          tipo: "pdf-documento",
          idProcessoDocumento: doc.idProcessoDocumento,
          numeroProcesso: processo.numeroProcesso,
          destino: dest,
          motivo: (err as Error).message,
          intentos: 1,
        });
      }
      await sleep(delayMs);
    }
  } catch (err) {
    log.error(`No se pudo abrir el detalle de ${processo.numeroProcesso}: ${(err as Error).message}`);
  }
}

export async function runScrape(options: ScrapeOptions): Promise<void> {
  const paths = outputPaths(options.outDir);
  ensureDir(paths.root);
  ensureDir(paths.pdfs);

  const client = createHttpClient();
  const solver = options.captchaSolver ?? manualCaptchaSolver;

  log.info(`Buscando con criterio: ${JSON.stringify(options.criteria)}`);
  const { viewState, result: firstResult } = await searchWithCaptchaRetry(
    client,
    options.criteria,
    paths,
    solver,
    options.captchaRetries ?? 3
  );
  let result = firstResult;
  log.info(`Búsqueda completada: ${result.totalResultados} resultados encontrados`);

  let processed = 0;
  const totalPages = result.paginacao?.totalPaginas ?? 1;
  const pagesToVisit = Math.min(options.maxPages, totalPages);

  for (let page = 1; page <= pagesToVisit; page++) {
    if (page > 1) {
      if (!result.paginacao) break;
      result = await goToPage(client, result.paginacao, page, viewState);
      await sleep(options.delayMs);
    }

    log.info(`Página ${page}/${pagesToVisit}: ${result.processos.length} procesos`);

    for (const processo of result.processos) {
      appendJsonLine(paths.processosJsonl, processo);
      await downloadPdfsForProcesso(client, processo, paths, options.downloadDocumentos, options.delayMs);

      processed++;
      if (options.maxProcesses && processed >= options.maxProcesses) {
        log.info(`Límite de ${options.maxProcesses} procesos alcanzado, deteniendo.`);
        return;
      }
    }
  }

  log.info(`Scraping finalizado. Procesos procesados: ${processed}`);
}

/**
 * Reintenta las descargas de PDF que quedaron registradas en failed.json en
 * una corrida anterior. No requiere resolver el captcha de nuevo porque sólo
 * reintenta descargas de PDF (no vuelve a ejecutar búsquedas).
 */
export async function retryFailed(outDir: string, delayMs: number): Promise<void> {
  const paths = outputPaths(outDir);
  const failed = readJsonSafe<FailedItem[]>(paths.failedJson, []);
  if (failed.length === 0) {
    log.info("No hay elementos fallidos para reintentar.");
    return;
  }

  const client = createHttpClient();
  const stillFailing: FailedItem[] = [];

  for (const item of failed) {
    try {
      ensureDir(path.dirname(item.destino));
      if (item.tipo === "pdf-comprovante" && item.idProcessoTrf) {
        await downloadReportPdf(client, item.idProcessoTrf, item.destino);
      } else if (item.tipo === "pdf-documento" && item.idProcessoDocumento) {
        await downloadDocumentoAsPdf(client, item.idProcessoDocumento, item.destino);
      } else {
        throw new Error("Item de fallo incompleto, no se puede reintentar");
      }
      log.info(`Reintento exitoso: ${item.destino}`);
    } catch (err) {
      log.error(`Reintento fallido para ${item.destino}: ${(err as Error).message}`);
      stillFailing.push({ ...item, intentos: item.intentos + 1, timestamp: new Date().toISOString() });
    }
    await sleep(delayMs);
  }

  writeJson(paths.failedJson, stillFailing);
  log.info(`Reintentos terminados. Pendientes: ${stillFailing.length}/${failed.length}`);
}
