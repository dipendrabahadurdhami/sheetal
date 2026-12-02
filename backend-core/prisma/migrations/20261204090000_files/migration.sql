-- Files app: folders, files and sharing for each business. New tables only.
CREATE TABLE "file_folders" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "parent_id" TEXT,
    "name" TEXT NOT NULL,
    "created_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "file_folders_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "file_folders_tenant_id_parent_id_idx" ON "file_folders"("tenant_id", "parent_id");

CREATE TABLE "stored_files" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "folder_id" TEXT,
    "name" TEXT NOT NULL,
    "ext" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "storage_name" TEXT NOT NULL,
    "uploaded_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stored_files_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "stored_files_tenant_id_folder_id_idx" ON "stored_files"("tenant_id", "folder_id");
CREATE INDEX "stored_files_tenant_id_uploaded_by_idx" ON "stored_files"("tenant_id", "uploaded_by");

CREATE TABLE "file_shares" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "target_type" TEXT NOT NULL,
    "target_id" TEXT NOT NULL,
    "user_id" TEXT,
    "created_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "file_shares_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "file_shares_tenant_id_target_type_target_id_idx" ON "file_shares"("tenant_id", "target_type", "target_id");
CREATE INDEX "file_shares_tenant_id_user_id_idx" ON "file_shares"("tenant_id", "user_id");
