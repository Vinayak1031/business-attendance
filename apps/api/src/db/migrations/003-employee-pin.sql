-- Employee login needs a hashed PIN. Safe to run where the column already exists.
ALTER TABLE employees
ADD COLUMN IF NOT EXISTS pin_hash TEXT;
