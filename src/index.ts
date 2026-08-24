import * as path from "path";
import { runScrape, retryFailed } from "./scraper";
import { log } from "./log";

function getArg(name: string, fallback?: string): string | undefined {
  const prefix = `--${name}=`;
  const found = process.argv.find((a) => a.startsWith(prefix));
  return found ? found.slice(prefix.length) : fallback;
}

function hasFlag(name: string): boolean {
  return process.argv.includes(`--${name}`);
}

async function main() {
  const command = process.argv[2] ?? "scrape";
  const outDir = getArg("outDir", path.join(process.cwd(), "output"))!;
  const delayMs = Number(getArg("delayMs", "700"));

  if (command === "scrape") {
    const nomeParte = getArg("nomeParte");
    const nomeParteAdvogado = getArg("nomeParteAdvogado");
    const numeroProcesso = getArg("numeroProcesso");
    const numeroCPFCNPJ = getArg("numeroCPFCNPJ");
    const semFiltro = !nomeParte && !nomeParteAdvogado && !numeroProcesso && !numeroCPFCNPJ;

    await runScrape({
      criteria: {
        nomeParte: semFiltro ? "a" : nomeParte,
        nomeParteAdvogado,
        numeroProcesso,
        numeroCPFCNPJ,
      },
      maxPages: Number(getArg("maxPages", "1")),
      maxProcesses: getArg("maxProcesses") ? Number(getArg("maxProcesses")) : undefined,
      downloadDocumentos: hasFlag("downloadDocumentos"),
      delayMs,
      outDir,
    });
    return;
  }

  if (command === "retry") {
    await retryFailed(outDir, delayMs);
    return;
  }

  log.error(`Comando desconocido: ${command}. Usa "scrape" o "retry".`);
  process.exitCode = 1;
}

main().catch((err) => {
  log.error(err instanceof Error ? err.stack ?? err.message : String(err));
  process.exitCode = 1;
});
