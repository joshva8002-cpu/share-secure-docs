# Secure Docs

A simple document-sharing website where the owner can:

- create a document or import an existing file
- choose whether the link is open to anyone or restricted
- generate a share link
- require visitors to request access by email when restricted
- optionally protect downloads with a password

## Run locally

```bash
node server.js
```

Open:

```text
http://localhost:3000
```

## Deploy

### Render

1. Push this project to GitHub.
2. In Render, create a new Web Service from the repo.
3. Render should detect [`render.yaml`](C:\Users\kingr\OneDrive\Documents\chatgpt\render.yaml).
4. After deploy, connect your custom domain `secure.docs.com`.
5. Add the DNS records Render asks for.

### Railway

1. Push this project to GitHub.
2. In Railway, create a new project from the repo.
3. Railway will use the `start` script from [`package.json`](C:\Users\kingr\OneDrive\Documents\chatgpt\package.json).
4. Add your custom domain `secure.docs.com` in Railway settings.
5. Add the DNS records Railway gives you.

## Production note

This app currently stores documents and requests in [`data/db.json`](C:\Users\kingr\OneDrive\Documents\chatgpt\data\db.json). That is okay for demo and testing, but for a real public deployment you should move storage to:

- a database for metadata
- object storage for uploaded files
- authentication for owner actions
