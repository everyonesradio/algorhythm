# 1. Accounts with Better Auth and email-link sign-in

- Status: accepted (2026-12-08, George)
- Ticket: TS-74 Personal Vinyl Collections

## Context

Library Phase 2 needs accounts: a digger's finds follow them across phones,
and live on a public crate page at `/@handle`. Phase 1 finds are anonymous and
tied to a random device key in `localStorage`.

FanSync is moving to Clerk (fan-sync#123). Sharing it would give one Everyone
account across both apps.

## Decision

Algorhythm gets its own accounts, separate from FanSync:

- **Better Auth** with the **magic-link** plugin. Sign-in is by email link
  only; no passwords, no social sign-in yet.
- Users, sessions and sign-in tokens live in the same MongoDB as the library,
  through Better Auth's Prisma adapter. MongoDB makes the ids
  (`generateId: false`).
- Sign-in emails go through the SendGrid account the waitlist uses, as a plain
  transactional message: no template, tracking or unsubscribe group.
- Accounts are off unless `BETTER_AUTH_SECRET` is set, so the library keeps
  working anonymously in any environment without it.
- A **Crate** (handle) is its own model, made when someone picks a handle.
  MongoDB counts every missing value in a unique index as a duplicate null, so
  an optional unique `handle` on `User` would allow only one user without one.
- **Crates are public** once a handle exists. No handle, no public page.

## Why not share Clerk with FanSync

- One account across two apps on different domains needs Clerk satellite
  domains, and ties Algorhythm's sign-in to FanSync's launch.
- Crates don't need anything from FanSync.
- Better Auth is free, keeps account data next to the library, and works with
  the pages router and Prisma 6 as they are.

## Consequences

- Two Everyone accounts for someone who uses both apps, until we link them.
  Linking later means matching verified emails, not migrating sign-in.
- We own session security: secret rotation signs everyone out, and the session
  cookie cache means a removed session can live up to 5 minutes.
- New env var: `BETTER_AUTH_SECRET`.
