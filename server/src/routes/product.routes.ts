import { Router, Request, Response } from 'express';
import { z } from 'zod';
import multer from 'multer';
import { ProductService } from '../services/product.service.js';
import { authenticateUser } from '../middleware/auth.js';
import { enforceTenantBoundary } from '../middleware/tenant.js';
import { validateBody } from '../middleware/validation.js';
import { requireOperationalAccess } from '../services/entitlements.service.js';

const router = Router();
const upload = multer({ limits: { fileSize: 10 * 1024 * 1024 } }); // 10MB max for CSV

const CreateProductSchema = z.object({
  title: z.string().min(1),
  handle: z.string().optional(),
  description: z.string().optional(),
  category: z.string().optional(),
  price: z.number().min(0),
  currency: z.string().optional(),
  availabilityStatus: z.enum(['in_stock', 'out_of_stock', 'discontinued']).optional(),
  imageUrls: z.array(z.string()).optional(),
  inventoryQuantity: z.number().int().min(0).optional(),
});

const UpdateProductSchema = z.object({
  title: z.string().optional(),
  description: z.string().optional(),
  category: z.string().optional(),
  price: z.number().min(0).optional(),
  currency: z.string().optional(),
  availabilityStatus: z.enum(['in_stock', 'out_of_stock', 'discontinued']).optional(),
  imageUrls: z.array(z.string()).optional(),
  inventoryQuantity: z.number().int().min(0).optional(),
});

// GET /api/products
router.get('/', authenticateUser, enforceTenantBoundary(), async (req: Request, res: Response) => {
  try {
    const products = ProductService.listProducts(req.organizationId!, {
      category: req.query.category as string,
      availability: req.query.availability as string,
      search: req.query.search as string,
      limit: req.query.limit ? parseInt(req.query.limit as string) : undefined,
      offset: req.query.offset ? parseInt(req.query.offset as string) : undefined,
    });
    res.json(products);
  } catch (err: any) {
    res.status(err.statusCode || 500).json({ error: err.message, correlationId: req.correlationId });
  }
});

// POST /api/products
router.post(
  '/',
  authenticateUser,
  enforceTenantBoundary(),
  validateBody(CreateProductSchema),
  async (req: Request, res: Response) => {
    try {
      const product = ProductService.createProduct(req.organizationId!, req.user!.id, req.body);
      res.status(201).json(product);
    } catch (err: any) {
      const status = err.statusCode || 500;
      res.status(status).json({
        success: false,
        error: {
          code: err.code || 'PRODUCT_ERROR',
          message: err.message,
          correlationId: req.correlationId,
        },
      });
    }
  }
);

// GET /api/products/:id
router.get('/:id', authenticateUser, enforceTenantBoundary(), async (req: Request, res: Response) => {
  try {
    const product = ProductService.getProduct(req.organizationId!, req.params.id as string);
    res.json(product);
  } catch (err: any) {
    res.status(err.statusCode || 500).json({ error: err.message, correlationId: req.correlationId });
  }
});

// PUT /api/products/:id
router.put(
  '/:id',
  authenticateUser,
  enforceTenantBoundary(),
  validateBody(UpdateProductSchema),
  async (req: Request, res: Response) => {
    try {
      const updated = ProductService.updateProduct(
        req.organizationId!,
        req.user!.id,
        req.params.id as string,
        req.body
      );
      res.json(updated);
    } catch (err: any) {
      res.status(err.statusCode || 500).json({ error: err.message, correlationId: req.correlationId });
    }
  }
);

// DELETE /api/products/:id
router.delete('/:id', authenticateUser, enforceTenantBoundary(), async (req: Request, res: Response) => {
  try {
    ProductService.deleteProduct(req.organizationId!, req.user!.id, req.params.id as string);
    res.json({ success: true, message: 'Product deleted' });
  } catch (err: any) {
    res.status(err.statusCode || 500).json({ error: err.message, correlationId: req.correlationId });
  }
});

// POST /api/products/import (CSV upload via file or raw text body)
// Importing a merchant's operational catalogue is gated: no business-specific
// operational records are ingested before verified payment and consent.
router.post(
  '/import',
  authenticateUser,
  enforceTenantBoundary(),
  requireOperationalAccess('product_import'),
  upload.single('file'),
  async (req: Request, res: Response) => {
    try {
      let csvContent = '';
      let filename = 'products.csv';

      if (req.file) {
        csvContent = req.file.buffer.toString('utf-8');
        filename = req.file.originalname || filename;
      } else if (req.body.csv) {
        csvContent = req.body.csv;
      } else {
        return res.status(400).json({ error: 'CSV file or raw CSV text is required' });
      }

      const result = await ProductService.importCsv(
        req.organizationId!,
        req.user!.id,
        csvContent,
        filename
      );

      res.status(result.errors.length > 0 && result.successfulRows === 0 ? 422 : 200).json(result);
    } catch (err: any) {
      res.status(err.statusCode || 500).json({ error: err.message, correlationId: req.correlationId });
    }
  }
);

export default router;
