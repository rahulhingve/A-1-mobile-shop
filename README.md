# Mobile Shop POS — Offline-First Retail & Inventory Platform

A zero-hardcoded, security-hardened, multi-platform Point-of-Sale & Inventory Management system engineered for Indian mobile retail shops.

## Key Capabilities
- **Serialized Mobile Inventory:** Track new & second-hand/exchange smartphones by 15-digit Luhn-validated `IMEI 1`, `IMEI 2`, and `Serial No`, with on-device **Photo OCR IMEI extraction** and manual entry.
- **Accessories & Spare Parts:** Quantity-based SKU inventory with low-stock threshold alerts and HSN codes.
- **Customizable Branded Billing Engine:**
  - Default **Cash Memo / Simple Bill** with **1-Click Optional GST Tax Invoice** toggle (GST-Inclusive reverse calc & GST-Exclusive, auto CGST+SGST intra-state / IGST inter-state + HSN summary).
  - **4 Built-In Print Templates:** Modern Tech (A4), Royal Black & Gold (A4), Clean B&W Laser Ink-Saver (A4), Compact Half-Page (A5).
  - **Dynamic Primary Brand Color Picker** (themes both the POS workspace and generated bills).
  - **Per-Bill Toggles:** Auto Digital Signature & Stamp vs. Manual Blank Sign Box, Dynamic Balance UPI QR / Static Shop QR / Hide QR, Old Phone Exchange Deduction row.
- **Payment, Split Tender, Udhar (Khata) & Shop EMI:** Cash + UPI + Card + Exchange + Third-Party Finance + Pending Udhar / Shop EMI installment schedules, partial repayments, and overdue aging dashboard.
- **Mobile Repairing Job Cards:** Intake checklist, photos, status workflow (`Received → Diagnosing → Waiting Parts → Ready → Delivered`), spare parts deduction, and repair billing.
- **Remote Billing & Live Shop Print Queue:** Create bills remotely on web/mobile and push instant print jobs to the shop's Windows PC.
- **Offline-First Sync:** Local IndexedDB cache (`Dexie.js`) + outbox queue for uninterrupted billing during poor connectivity.
- **1-Click WhatsApp Sharing:** Free Phase-1 native share / WhatsApp Web integration with secure signed read-only customer invoice links, behind a clean `INotificationProvider` interface ready for future Meta Cloud API.
- **Role-Based Access Control (RBAC):** Strict server-side isolation between `OWNER` and `STAFF` roles (purchase prices, profit margins, supplier info, void/delete, private ID proofs, and shop settings are stripped/blocked at the API layer).

## Release Channels & Git Protocol
- `main`: **Stable production channel only.** Never receives untested commits or prerelease tags.
- `develop`: **Active integration branch.** All features & release candidates (`v*-rc.*`) are cut from `develop`.
- Release Candidates (`v0.1.0-rc.1`, etc.) are published strictly as GitHub **Pre-releases** until explicitly promoted to a stable `v1.0.0` release.

## Quick Local Setup (Zero Cloud Accounts Required)
```bash
cp .env.example .env.local
# Edit .env.local and set 32+ char random strings for SESSION_SECRET, PUBLIC_BILL_SIGNING_SECRET, MEDIA_SIGNING_SECRET
npm install
npm run dev
```
- API runs at `http://localhost:8787` (using local SQLite `file:./local-shop.db` automatically when no Turso cloud token is set).
- Web POS runs at `http://localhost:5173`.
- On first launch, complete the **First-Run Shop Setup Wizard** to create the Owner account and configure your shop profile, logo, signature, GSTIN, and primary color — zero shop data is ever hardcoded in the repository.

## Quality & Security Verification
```bash
npm run verify
```
Runs strict TypeScript checking, ESLint, production builds, unit tests, API integration & RBAC penetration tests, and automated zero-leak repository & bundle scans.
