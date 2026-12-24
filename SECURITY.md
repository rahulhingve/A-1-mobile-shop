# Security Policy

## Public Repository Zero-Leak Policy
This repository is public and strictly enforces zero hardcoded secrets and zero real PII:
- Never commit `.env*`, signing keystores (`*.keystore`, `*.jks`, `*.pem`), local databases (`*.db`), real customer invoices, ID proofs, or real owner signatures.
- All shop details (name, address, phone, GSTIN, UPI ID, logo, signature) are configured at runtime through the authenticated `OWNER` Settings panel.
- CI runs `gitleaks` plus automated bundle-leak and repo-hygiene tests on every push and pull request.

## Application Security Architecture
- **Password & PIN Storage:** Salted `scrypt` (`node:crypto`) with timing-safe comparison.
- **Sessions:** Revocable DB-backed sessions with HMAC-signed tokens (`HttpOnly`, `SameSite=Lax`, `Secure` in production) and sliding-window login rate limiting.
- **Server-Side RBAC:** Cost/margin fields (`purchasePricePaise`, `supplierName`, `supplierInvoiceNo`, `profitPaise`) and private media URLs are stripped in API serializers for `STAFF` sessions.
- **Private Media:** Sensitive files (second-hand seller ID proofs, digital signatures) are served strictly via short-lived HMAC-signed URLs scoped to authorized roles.
- **Public Bill Links:** Customer WhatsApp invoice links use cryptographically random 256-bit tokens + HMAC verification and return strictly buyer-safe read-only projections.
- **SQLi / XSS / Headers:** Parameterized Drizzle queries, strict Zod validation on all inputs, CSP, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, and strict CORS allowlists.

## Reporting a Vulnerability
Please open a private GitHub Security Advisory on this repository rather than filing a public issue.
