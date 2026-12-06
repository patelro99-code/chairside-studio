export type SourceType = "pdf" | "pptx" | "docx" | "text" | "markdown";

/** Where a passage came from inside the original file. */
export type Location =
  | { page: number }
  | { pages: [number, number] }
  | { slide: number }
  | { slides: [number, number] }
  | { section: string }
  | Record<string, never>;

/** A naturally bounded piece of a document: one PDF page, one slide, one heading section. */
export interface Section {
  text: string;
  heading: string | null;
  /** 1-based page or slide number, when the format has them. */
  index: number | null;
  kind: "page" | "slide" | "section";
}

export interface ExtractedDocument {
  sourceType: SourceType;
  sections: Section[];
  /** Pages (PDF) or slides (PPTX); null for flowing documents. */
  pageCount: number | null;
}

export interface Chunk {
  chunkIndex: number;
  content: string;
  heading: string | null;
  location: Location;
  tokenEstimate: number;
}
