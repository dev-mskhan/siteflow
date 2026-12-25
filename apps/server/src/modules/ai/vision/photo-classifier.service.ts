// apps/server/src/modules/ai/vision/photo-classifier.service.ts
import { z } from 'zod';
import { HumanMessage } from '@langchain/core/messages';
import { createModel } from '../graph/model-factory.js';

export const PhotoCategorySchema = z.enum([
  'PROGRESS',
  'DEFICIENCY',
  'SAFETY_ISSUE',
  'MATERIAL_DELIVERY',
  'EQUIPMENT',
  'OTHER',
]);

export type PhotoCategory = z.infer<typeof PhotoCategorySchema>;

export const PhotoAnalysisSchema = z.object({
  category: PhotoCategorySchema,
  description: z.string(),
  suggestedTags: z.array(z.string()).max(10),
  confidence: z.number().min(0).max(1),
  detectedIssues: z
    .array(
      z.object({
        type: z.enum(['SAFETY', 'QUALITY', 'MATERIAL', 'NONE']),
        severity: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']).optional(),
        description: z.string(),
      })
    )
    .optional(),
});

export type PhotoAnalysis = z.infer<typeof PhotoAnalysisSchema>;

export class PhotoClassifierService {
  async analyzePhoto(imageBase64: string): Promise<PhotoAnalysis> {
    const model = createModel('cheap', { temperature: 0.3 });
    const structured = model.withStructuredOutput(PhotoAnalysisSchema);

    const prompt = `Analyze this construction site photo. Classify it and describe what you see. Identify any safety, quality, or material issues present.`;

    const result = await structured.invoke([
      new HumanMessage({
        content: [
          { type: 'text', text: prompt },
          {
            type: 'image_url',
            image_url: { url: `data:image/jpeg;base64,${imageBase64}` },
          },
        ],
      }),
    ]);

    return PhotoAnalysisSchema.parse(result);
  }

  generateFieldLogDraft(
    analysis: PhotoAnalysis,
    metadata: {
      location: string;
      timestamp: Date;
      uploadedBy: string;
    }
  ): {
    title: string;
    description: string;
    category: PhotoCategory;
    tags: string[];
    requiresApproval: boolean;
  } {
    return {
      title: `${analysis.category} - ${metadata.location}`,
      description: `${analysis.description}\n\n[Photo taken on ${metadata.timestamp.toISOString()}]\n[Uploaded by ${metadata.uploadedBy}]`,
      category: analysis.category,
      tags: analysis.suggestedTags,
      requiresApproval: true, // NEVER auto-save
    };
  }
}
