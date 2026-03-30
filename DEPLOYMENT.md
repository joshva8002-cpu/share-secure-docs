# Deploying as `secure.docs.com`

This app is now ready to generate share links from the real deployed host.

## What you need

1. A real domain registrar account
2. A purchased domain such as `secure.docs.com` or a parent domain like `yourdomain.com`
3. A hosting provider for the Node app
4. DNS access for pointing the domain to the hosting provider
5. SSL enabled so the site runs on `https`

## Recommended simple path

1. Buy a domain from a registrar like Namecheap, GoDaddy, Porkbun, or Cloudflare Registrar.
2. Create a subdomain such as `secure.docs.com` in your DNS settings.
3. Deploy this app to a Node-friendly host like Render, Railway, Fly.io, or a VPS.
4. In the host dashboard, connect the custom domain `secure.docs.com`.
5. Add the DNS record requested by the host.
6. Wait for SSL provisioning to complete.
7. Open `https://secure.docs.com`.

## Run command on the host

```bash
node server.js
```

## Important note

This project stores documents in `data/db.json`, which is fine for local demos and light testing, but not ideal for production because many hosts use ephemeral storage. For a real public website, move document and request storage to a database or persistent file storage.

## Better production upgrade

- Store metadata in PostgreSQL, MySQL, or MongoDB
- Store uploaded files in S3, Cloudinary, or similar object storage
- Add owner login before allowing approve/reject actions
- Add email notifications for restricted access requests
