# moosik Community Lyrics Cache (Cloudflare Worker + D1)

1. Log in to Cloudflare:
   ```powershell
   npx wrangler login
   ```
2. Create the free D1 database and copy the `database_id` it prints into `wrangler.toml`:
   ```powershell
   npx wrangler d1 create moosik-lyrics-cache
   ```
3. Apply the schema remotely:
   ```powershell
   npx wrangler d1 execute moosik-lyrics-cache --remote --file=schema.sql
   ```
4. Deploy the Worker and copy the `*.workers.dev` URL it prints:
   ```powershell
   npx wrangler deploy
   ```
