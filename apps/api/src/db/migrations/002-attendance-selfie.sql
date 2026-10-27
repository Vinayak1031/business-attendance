ALTER TABLE attendance
ADD COLUMN IF NOT EXISTS selfie_data_url TEXT;

-- Existing historical attendance records can remain without a photo.
-- New attendance submissions are required to include a camera selfie by the API.
