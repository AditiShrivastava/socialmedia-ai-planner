
export interface AnalysisResult {
  topImages: AnalyzedImage[];
}

export interface AnalyzedImage {
  index: number;
  reason: string;
  score: number;
  originalUrl?: string;
}
