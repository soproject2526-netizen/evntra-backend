-- ENVENZA Security Hardening Migration (Checklist C15, C16, C21, C27, C28, L01)
-- Run on staging first, take a backup on production before executing on Railway MySQL.

ALTER TABLE `user`
  ADD COLUMN `status` ENUM('active', 'suspended', 'deleted') NOT NULL DEFAULT 'active',
  ADD COLUMN `token_version` INT NOT NULL DEFAULT 0,
  ADD COLUMN `mfa_enabled` TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN `mfa_secret` VARCHAR(128) NULL DEFAULT NULL;

CREATE INDEX `idx_user_status` ON `user` (`status`);
