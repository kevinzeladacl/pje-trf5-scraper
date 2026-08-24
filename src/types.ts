export interface ProcessoResumo {
  idProcessoTrf: string;
  numeroProcesso: string;
  classeJudicial: string;
  partes: { tipo: string; nome: string }[];
  orgaoJulgador: string;
  assunto: string;
  ultimoEvento: string;
  signedIdProcessoTrf: string | null;
}

export interface DocumentoProcesso {
  idProcessoDocumento: string;
  titulo: string;
  data: string;
}

export interface PaginacaoInfo {
  formId: string;
  inputName: string;
  containerId: string;
  ajaxParamName: string;
  totalPaginas: number;
  paginaAtual: number;
}

export interface SearchResult {
  processos: ProcessoResumo[];
  totalResultados: number;
  paginacao: PaginacaoInfo | null;
}

export interface FailedItem {
  tipo: "pdf-comprovante" | "pdf-documento";
  idProcessoTrf?: string;
  idProcessoDocumento?: string;
  numeroProcesso: string;
  destino: string;
  motivo: string;
  intentos: number;
  timestamp: string;
}

export interface SearchCriteria {
  nomeParte?: string;
  nomeParteAdvogado?: string;
  numeroProcesso?: string;
  numeroCPFCNPJ?: string;
}
