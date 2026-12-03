-- Expand biscuit / brush / rice aliases for fuzzy lexical matching on live shops.
-- Embeddings stay as-is; match prefers strong alias hits before the vector path.

UPDATE products
SET aliases = ARRAY['toothbrush', 'brush', 'tooth brush', 'brushes', 'टूथब्रश', 'ब्रश']
WHERE sku = 'BRUSH';

UPDATE products
SET aliases = ARRAY['rice', 'rice 1kg', 'chawal', 'chawal 1kg', 'chaawal', 'चावल']
WHERE sku = 'RICE-1';

UPDATE products
SET aliases = ARRAY['parle g', 'parle-g', 'parleg', 'parle', 'biscuit', 'biscuits', 'बिस्किट']
WHERE sku = 'BISCUIT';
