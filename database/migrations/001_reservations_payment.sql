-- Jalankan satu kali pada database ngeWARteg yang sudah ada (backup dahulu).
-- MySQL 8 / MariaDB 10.5+
ALTER TABLE reservations
  MODIFY payment_status ENUM('pending','paid','failed','expired') NOT NULL DEFAULT 'pending',
  ADD COLUMN total_amount INT UNSIGNED NOT NULL DEFAULT 0 AFTER booking_fee,
  ADD COLUMN remaining_amount INT UNSIGNED NOT NULL DEFAULT 0 AFTER total_amount,
  ADD COLUMN payment_order_id VARCHAR(80) NULL AFTER remaining_amount,
  ADD COLUMN payment_token VARCHAR(255) NULL AFTER payment_order_id,
  ADD COLUMN payment_url TEXT NULL AFTER payment_token,
  ADD COLUMN payment_expires_at DATETIME NULL AFTER payment_url,
  ADD COLUMN paid_at DATETIME NULL AFTER payment_expires_at,
  ADD COLUMN stock_released_at DATETIME NULL AFTER paid_at,
  ADD COLUMN updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP AFTER stock_released_at,
  ADD UNIQUE KEY uq_res_payment_order (payment_order_id),
  ADD KEY idx_res_payment_expiry (payment_status, payment_expires_at);

-- Backfill untuk baris draft lama; tidak mengubah nominal booking fee.
UPDATE reservations
SET total_amount = unit_price * qty,
    remaining_amount = GREATEST(0, (unit_price * qty) - booking_fee)
WHERE total_amount = 0;
