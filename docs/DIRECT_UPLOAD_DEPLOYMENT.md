# Deploy signed direct uploads on Render

Deploy the backend change before deploying the matching frontend change. The
frontend uses new prepare/complete endpoints, so deploying only the frontend
against an old backend will not work.

## Render backend

- Keep the existing Node runtime, build command and start command. The new direct
  upload endpoints do not invoke ImageMagick or FFmpeg. Legacy multipart upload
  endpoints still use those executables for compatibility.
- Keep `DATABASE_URL`, existing authentication configuration and `FRONTEND_URL`.
  Set `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` in
  Render's environment settings. Never put the API secret in frontend variables.
- The API key must allow signed uploads, resource metadata lookup and deletion.
  No unsigned upload preset is needed. The backend signs fixed authenticated
  upload parameters and verifies metadata via the Cloudinary Admin API.
- This change adds no database migration. The prior feature release still
  requires migrations 0001–0006 on the selected Neon database.
- Continue scheduling the existing cleanup command (`npm run cleanup` after
  build). Direct-upload cancellation cannot revoke Cloudinary signatures;
  cleanup preserves the signing-window safety horizon.

## Frontend

Keep `VITE_API_BASE_URL` pointing to the deployed backend. Build and deploy the
matching frontend commit, then reload the page to use the new asset bundle.
Requests go browser → backend prepare → Cloudinary → backend complete → attach.
The browser sends application credentials only to the backend, never Cloudinary.

## Verify after deployment

1. Log in and upload a small PNG/JPEG story. Network should show a successful
   `/media/assets/prepare`, an HTTPS `api.cloudinary.com` upload, then
   `/media/assets/<id>/complete`, followed by story creation.
2. Verify a second authorized account can view the story and an unauthorized
   account cannot fetch its protected content through the backend.
3. Retry a failed upload and test avatar/cover replacement and removal.
4. A remaining `POST /media/assets` multipart request indicates an older client
   or a legacy API consumer. It is not the new direct-upload path.

Local tests use a provider fixture and do not prove real Cloudinary account
permissions, delivery configuration or provider rate limits. Direct-upload
quotas govern accepted application assets; signatures do not bind file bytes
and cannot guarantee a hard cap on provider storage/billing. See
`DIRECT_UPLOAD_CONTRACT.md` for the validation and cleanup contract.
