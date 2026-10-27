ALTER TABLE employees
ADD COLUMN IF NOT EXISTS face_enrollment_status
VARCHAR(20) NOT NULL DEFAULT 'not_enrolled';

ALTER TABLE employees
ADD COLUMN IF NOT EXISTS face_enrollment_submitted_at
TIMESTAMPTZ;

DO $$
BEGIN
  ALTER TABLE employees
  ADD CONSTRAINT employees_face_enrollment_status_check
  CHECK (
    face_enrollment_status IN (
      'not_enrolled',
      'pending',
      'approved',
      'rejected'
    )
  );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
