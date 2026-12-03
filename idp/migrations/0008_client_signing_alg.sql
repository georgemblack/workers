-- The algorithm each client's tokens are signed with, e.g. "ML-DSA-44".
-- NULL means the default (ES256), which is what every existing client gets.
ALTER TABLE clients ADD COLUMN signing_alg TEXT;
