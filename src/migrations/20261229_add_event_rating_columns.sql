-- Add aggregated rating columns used by Event model and reviewController.
-- Without these columns GET /api/reviews/event/:id returns 500 and
-- POST /api/reviews fails when updating event rating averages.

ALTER TABLE `events`
  ADD COLUMN `average_rating` DECIMAL(3, 2) NOT NULL DEFAULT 0,
  ADD COLUMN `total_reviews` INT NOT NULL DEFAULT 0;
