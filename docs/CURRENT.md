# PlayPitch: current state

Version 0.1.0 (18 Dec 2026). Database layer and sample data only; no panels or APIs yet.

- Plan: v2, "SU and site admin panels: build plan" (Claude Doc).
- SU: `su` schema in its own database. Credits are created only by `su.send_credits`.
- Site: schemas `core`, `catalog`, `feed`, `bets`. Every credit move goes through `core._move`
  (row locks, ledger row on each side, no negative balance except the house wallet).
- Roles: owner -> admin, manager; admin -> manager; manager -> players only. Enforced by triggers and `core.staff_transfer`.
- Stake limits: `core.org_settings.min_stake/max_stake`, overridden per game in `catalog.org_games`,
  checked only in `bets.place_bet`.
- Not yet built: Row-Level Security policies and app roles, control API with HMAC and mutual TLS, SU and site panels, homepage.
