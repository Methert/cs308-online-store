-- Storage rules for support chat attachments (requirement 13).
-- The files are kept on the server under storage/support-attachments/, outside public/, and are
-- served only through GET /api/support/attachments/:id after the same checks as the chat itself.
-- These rules make sure a row can only point to a file the server generated:

-- 1. storage_path is the random name the API gives the file (a UUID and the extension of its real
--    type), never a folder or a name the customer chose, so it can never point outside the
--    attachment folder ("../../.env").
ALTER TABLE "support_attachments" ADD CONSTRAINT "support_attachments_storage_path_check" CHECK ("storage_path" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(pdf|jpg|png|gif|webp|mp4|webm|mov)$');

-- 2. The extension matches the stored type, so a file is always served with the right type.
ALTER TABLE "support_attachments" ADD CONSTRAINT "support_attachments_storage_type_check" CHECK (
  CASE "mime_type"
    WHEN 'application/pdf' THEN "storage_path" LIKE '%.pdf'
    WHEN 'image/jpeg' THEN "storage_path" LIKE '%.jpg'
    WHEN 'image/png' THEN "storage_path" LIKE '%.png'
    WHEN 'image/gif' THEN "storage_path" LIKE '%.gif'
    WHEN 'image/webp' THEN "storage_path" LIKE '%.webp'
    WHEN 'video/mp4' THEN "storage_path" LIKE '%.mp4'
    WHEN 'video/webm' THEN "storage_path" LIKE '%.webm'
    WHEN 'video/quicktime' THEN "storage_path" LIKE '%.mov'
    ELSE false
  END
);

-- 3. Two rows never share one file: deleting one chat must not delete another chat's file.
CREATE UNIQUE INDEX "support_attachments_storage_path_key" ON "support_attachments"("storage_path");

-- 4. The name shown to the people in the chat: 1-255 characters, no folders and no control
--    characters (it is put in the Content-Disposition header of the download).
ALTER TABLE "support_attachments" ADD CONSTRAINT "support_attachments_file_name_check" CHECK (
  char_length("file_name") BETWEEN 1 AND 255
  AND "file_name" !~ '[/\\[:cntrl:]"]'
  AND btrim("file_name") <> ''
);
