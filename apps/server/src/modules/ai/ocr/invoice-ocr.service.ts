// apps/server/src/modules/ai/ocr/invoice-ocr.service.ts
import { z } from 'zod';
import { HumanMessage } from '@langchain/core/messages';
import { createModel } from '../graph/model-factory.js';

export const InvoiceExtractionSchema = z.object({
  invoiceNumber: z.string(),
  invoiceDate: z.string(),
  dueDate: z.string().optional(),
  vendorName: z.string(),
  vendorAddress: z.string().optional(),
  totalAmount: z.number(),
  currency: z.string().default('USD'),
  taxAmount: z.number().optional(),
  lineItems: z
    .array(
      z.object({
        description: z.string(),
        quantity: z.number().optional(),
        unitPrice: z.number().optional(),
        amount: z.number(),
      })
    )
    .optional(),
  poNumber: z.string().optional(),
  confidence: z.number().min(0).max(1),
});

export type InvoiceExtraction = z.infer<typeof InvoiceExtractionSchema>;

export class InvoiceOcrService {
  async extractInvoice(imageBase64: string): Promise<InvoiceExtraction> {
    const model = createModel('cheap', { temperature: 0 });
    const structured = model.withStructuredOutput(InvoiceExtractionSchema);

    const prompt = `Extract invoice information from this image. Populate every field you can read from the document. Set confidence to a value between 0 and 1 reflecting how certain you are.`;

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

    return InvoiceExtractionSchema.parse(result);
  }

  async matchPurchaseOrder(
    extraction: InvoiceExtraction,
    purchaseOrders: Array<{
      poNumber: string;
      vendorName: string;
      totalAmount: number;
      status: string;
    }>
  ): Promise<{
    matched: boolean;
    poMatch?: {
      poNumber: string;
      vendorMatch: boolean;
      amountMatch: boolean;
      amountDiff: number;
    };
    requiresReview: boolean;
    reviewReason?: string;
  }> {
    if (!extraction.poNumber) {
      return {
        matched: false,
        requiresReview: true,
        reviewReason: 'No PO number found on invoice',
      };
    }

    const po = purchaseOrders.find(
      (p) => p.poNumber === extraction.poNumber && p.status === 'APPROVED'
    );

    if (!po) {
      return {
        matched: false,
        requiresReview: true,
        reviewReason: `PO ${extraction.poNumber} not found or not approved`,
      };
    }

    const vendorMatch =
      po.vendorName.toLowerCase().trim() === extraction.vendorName.toLowerCase().trim();
    const amountDiff = Math.abs(po.totalAmount - extraction.totalAmount);
    const amountMatch = amountDiff < 0.01;

    const requiresReview = !vendorMatch || !amountMatch || extraction.confidence < 0.85;
    const reviewReason = !vendorMatch
      ? 'Vendor name mismatch'
      : !amountMatch
        ? `Amount mismatch: PO $${po.totalAmount}, Invoice $${extraction.totalAmount}`
        : extraction.confidence < 0.85
          ? 'Low OCR confidence'
          : undefined;

    return {
      matched: vendorMatch && amountMatch,
      poMatch: {
        poNumber: po.poNumber,
        vendorMatch,
        amountMatch,
        amountDiff,
      },
      requiresReview,
      reviewReason,
    };
  }
}
