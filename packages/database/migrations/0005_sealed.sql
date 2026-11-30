-- Sealed family messages (Specification Section 47): the index keeps the ciphertext and nonce so that a family can
-- decrypt its messages in the browser. The index never holds sealed plaintext.
ALTER TABLE published_messages ADD COLUMN sealed_json TEXT;
