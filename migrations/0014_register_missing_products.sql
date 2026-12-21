-- Registers the real deployed projects discovered missing from the products
-- table during a live scan of the Cloudflare account (Workers scripts, Pages
-- projects, and their Custom Domains) against what was actually registered.
-- Confirmed by name/hostname against the live API; positioning/icp/locales
-- are left blank rather than invented, since positioning feeds the
-- engagement reply-drafting feature and a wrong guess there is worse than
-- an empty field - fill them in before relying on that feature for these.
-- Apply remote: npx wrangler d1 execute threads-autoposter --remote --command "$(cat migrations/0014_register_missing_products.sql)"
-- Apply local:  npx wrangler d1 execute threads-autoposter --local --file=migrations/0014_register_missing_products.sql

INSERT INTO products (id, slug, name, url, status, positioning, icp, locales, asset_path, created_at, updated_at)
SELECT 'prod_clinic', 'clinic', 'Clinic', 'https://clinic.ryanxu.dev', 'active', '', '', '', '', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM products WHERE slug = 'clinic');

INSERT INTO products (id, slug, name, url, status, positioning, icp, locales, asset_path, created_at, updated_at)
SELECT 'prod_positionlens', 'positionlens', 'PositionLens', 'https://position-lens.ryanxu.dev', 'active', '', '', '', '', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM products WHERE slug = 'positionlens');

INSERT INTO products (id, slug, name, url, status, positioning, icp, locales, asset_path, created_at, updated_at)
SELECT 'prod_farewatch', 'farewatch', 'Farewatch', 'https://farewatch.ryanxu.dev', 'active', '', '', '', '', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM products WHERE slug = 'farewatch');

INSERT INTO products (id, slug, name, url, status, positioning, icp, locales, asset_path, created_at, updated_at)
SELECT 'prod_bubblewaffle', 'bubblewaffle', 'BubbleWaffle', 'https://bubble.ryanxu.dev', 'active', '', '', '', '', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM products WHERE slug = 'bubblewaffle');

INSERT INTO products (id, slug, name, url, status, positioning, icp, locales, asset_path, created_at, updated_at)
SELECT 'prod_pass10x', 'pass10x', 'Pass10x', 'https://parking.ryanxu.dev', 'active', '', '', '', '', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM products WHERE slug = 'pass10x');

-- Two resources, one project: finance-web-ui (Pages) at stock.ryanxu.dev,
-- finance-api (Worker) at api.stock.ryanxu.dev - the subdomain-matching fix
-- in groupDeployedAppsByProject folds the API in under this same product.
INSERT INTO products (id, slug, name, url, status, positioning, icp, locales, asset_path, created_at, updated_at)
SELECT 'prod_financeweb', 'financeweb', 'FinanceWeb', 'https://stock.ryanxu.dev', 'active', '', '', '', '', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM products WHERE slug = 'financeweb');

INSERT INTO products (id, slug, name, url, status, positioning, icp, locales, asset_path, created_at, updated_at)
SELECT 'prod_personalsite', 'personalsite', 'Personal Site', 'https://ryanxu.dev', 'active', '', '', '', '', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM products WHERE slug = 'personalsite');

INSERT INTO products (id, slug, name, url, status, positioning, icp, locales, asset_path, created_at, updated_at)
SELECT 'prod_fillpdf', 'fillpdf', 'FillPDF', 'https://formfill.ryanxu.dev', 'active', '', '', '', '', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM products WHERE slug = 'fillpdf');
