import { z } from 'zod';

/**
 * Validation for the structured course-analysis result.
 *
 * The deterministic engine produces the numbers, but this schema is still the
 * boundary: every response the UI receives is shape-checked so a malformed
 * object can never reach React.
 */

export const importanceSchema = z.enum(['high', 'medium', 'low']);

export const syllabusUnitSchema = z
  .object({
    unitNumber: z.number().int().min(1),
    unitName: z.string().min(1).max(200),
    topics: z.array(z.string().min(1)).default([]),
    weightage: z.string().nullable().default(null),
    sourceDocument: z.string().nullable().optional(),
  })
  .passthrough();

export const prerequisiteSchema = z
  .object({
    topic: z.string().min(1).max(200),
    prerequisiteTopic: z.string().min(1).max(200),
    reason: z.string().min(1).max(500),
    sourceDocument: z.string().optional(),
  })
  .passthrough();

export const yearTrendItemSchema = z.object({
  topic: z.string().min(1).max(200),
  yearlyCounts: z.record(z.string(), z.number().int()).default({}),
});

export const questionTypeItemSchema = z.object({
  type: z.enum(['theory', 'numerical', 'derivation', 'diagram', 'other']),
  count: z.number().int().min(0),
  percentage: z.number().min(0).max(100),
});

export const unitDistributionItemSchema = z
  .object({
    unitNumber: z.number().int().min(1),
    unitName: z.string().min(1).max(200),
    questionCount: z.number().int().min(0),
    paperCount: z.number().int().min(0),
    totalPapers: z.number().int().min(0),
    percentage: z.number().min(0).max(100),
    coveredTopicsCount: z.number().int().min(0).optional(),
    totalTopicsCount: z.number().int().min(0).optional(),
    topics: z.array(z.string()).default([]),
  })
  .passthrough();

export const crossDocMatrixItemSchema = z
  .object({
    topic: z.string().min(1).max(200),
    unitName: z.string().nullable().default(null),
    pyqFrequency: z.number().int().min(0),
    totalPapers: z.number().int().min(0),
    years: z.array(z.string()).default([]),
    relevantQuestions: z
      .array(
        z.object({
          paperName: z.string(),
          year: z.string(),
          question: z.string(),
          uncertain: z.boolean().optional(),
        })
      )
      .default([]),
    notesCovered: z.boolean().default(false),
    notesSources: z
      .array(
        z.object({
          documentName: z.string(),
          pageNumber: z.number().default(1),
        })
      )
      .default([]),
    notesAvailable: z.boolean().optional(),
    coverageConfidence: z.number().min(0).max(1).optional(),
    status: z.enum(['high-priority', 'gap', 'covered', 'low-yield']),
    quadrant: z
      .enum([
        'high-freq-adequate-notes',
        'high-freq-insufficient-notes',
        'low-freq-adequate-notes',
        'low-freq-insufficient-notes',
        'not-observed-in-pyqs',
      ])
      .optional(),
    preparationPriority: z.enum(['High', 'Medium', 'Low']).optional(),
  })
  .passthrough();

export const topicSchema = z
  .object({
    name: z.string().min(1).max(200),
    unitName: z.string().nullable().default(null),
    frequency: z.number().int().min(0),
    totalPapers: z.number().int().min(0),
    papers: z.array(z.string().min(1)).default([]),
    importance: importanceSchema,
    questionPatterns: z.array(z.string().min(1)).default([]),
    reason: z.string().min(1).max(1500),
    source: z.enum(['syllabus', 'pyq']).optional(),
    mappingConfidence: z.number().min(0).max(1).optional(),
    uncertainMappings: z.number().int().min(0).optional(),
    evidenceQuestions: z.number().int().min(0).optional(),
  })
  .passthrough();

export const questionPatternSchema = z.object({
  pattern: z.string().min(1).max(600),
  type: z.enum(['theory', 'numerical', 'derivation', 'diagram', 'other']).default('theory'),
  frequency: z.number().int().min(0),
  examples: z.array(z.string().min(1)).max(12).default([]),
});

export const preparationOrderItemSchema = z.object({
  topic: z.string().min(1).max(200),
  priority: z.number().int().min(1).max(100),
  reason: z.string().min(1).max(1000),
});

export const priorityMatrixItemSchema = z
  .object({
    rank: z.number().int().min(1),
    topic: z.string().min(1).max(200),
    unitName: z.string().nullable().optional(),
    pyqFrequency: z.number().int().min(0),
    totalPapers: z.number().int().min(0).optional(),
    frequencyRatio: z.number().min(0).max(1),
    notesCovered: z.boolean(),
    priorityScore: z.number().min(0).max(1),
    priorityTier: z.enum(['High', 'Medium', 'Low']).optional(),
    evidence: z.string(),
  })
  .passthrough();

export const analysisQuestionSchema = z
  .object({
    question: z.string().min(1),
    type: z.enum(['theory', 'numerical', 'derivation', 'diagram', 'other']).optional(),
    topics: z.array(z.string()).optional(),
    mappingConfidence: z.number().min(0).max(1).optional(),
    uncertain: z.boolean().optional(),
  })
  .passthrough();

export const paperStatusSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    status: z.enum(['ok', 'failed']),
    error: z.string().nullable().optional(),
    year: z.string().nullable().optional(),
    questions: z.array(analysisQuestionSchema).default([]),
  })
  .passthrough();

export const analysisResultSchema = z
  .object({
    summary: z
      .object({
        papersUploaded: z.number().int().min(0),
        papersAnalyzed: z.number().int().min(0),
        papersFailed: z.number().int().min(0),
        syllabusDocsCount: z.number().int().min(0).optional(),
        notesDocsCount: z.number().int().min(0).optional(),
        questionsDetected: z.number().int().min(0),
        topicsDetected: z.number().int().min(0),
        repeatedPatternsDetected: z.number().int().min(0),
        unitsDetected: z.number().int().min(0).optional(),
      })
      .passthrough(),
    papers: z.array(paperStatusSchema).default([]),
    syllabusUnits: z.array(syllabusUnitSchema).default([]),
    prerequisites: z.array(prerequisiteSchema).default([]),
    topics: z.array(topicSchema).max(200).default([]),
    questionPatterns: z.array(questionPatternSchema).max(60).default([]),
    yearTrends: z.array(yearTrendItemSchema).default([]),
    questionTypes: z.array(questionTypeItemSchema).default([]),
    unitDistribution: z.array(unitDistributionItemSchema).default([]),
    crossDocumentMatrix: z.array(crossDocMatrixItemSchema).default([]),
    preparationOrder: z.array(preparationOrderItemSchema).max(100).default([]),
    priorityMatrix: z.array(priorityMatrixItemSchema).default([]),
    mappingQuality: z
      .object({
        totalQuestions: z.number().int().min(0),
        confidentMappings: z.number().int().min(0),
        uncertainMappings: z.number().int().min(0),
        unmappedQuestions: z.number().int().min(0),
        method: z.string(),
        notes: z.string().optional(),
      })
      .passthrough()
      .optional(),
    analysisMethod: z.string().optional(),
    analyzedAt: z.string().optional(),
  })
  .passthrough();

/** Validate + normalize the analysis result before it leaves the server. */
export function validateAnalysis(raw) {
  const parsed = analysisResultSchema.parse(raw ?? {});

  // Invariant checks: frequency can never exceed the paper count.
  for (const topic of parsed.topics) {
    if (topic.frequency > topic.totalPapers) {
      throw new Error(`Invalid analysis: topic "${topic.name}" frequency exceeds total papers.`);
    }
  }
  for (const item of parsed.crossDocumentMatrix) {
    if (item.pyqFrequency > item.totalPapers) {
      throw new Error(`Invalid analysis: matrix item "${item.topic}" frequency exceeds total papers.`);
    }
  }

  return parsed;
}
