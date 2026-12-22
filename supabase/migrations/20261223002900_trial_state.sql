-- A one-month free trial is its own billing state. Kept in its own migration because Postgres can't use
-- a new enum value in the transaction that adds it. Safe to re-run.
alter type billing.state add value if not exists 'trial_active' before 'pilot_active';
