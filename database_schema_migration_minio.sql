-- Schéma PostgreSQL optimisé pour MinIO
-- Migration depuis l'ancien schéma avec stockage bytea

-- ========================================
-- MIGRATION DES DONNÉES EXISTANTES
-- ========================================

-- 1. Créer des tables temporaires pour sauvegarder les données
CREATE TABLE IF NOT EXISTS temp_ronde_types_backup AS 
SELECT * FROM ronde_types;

CREATE TABLE IF NOT EXISTS temp_ronde_images_backup AS 
SELECT * FROM ronde_images;

-- ========================================
-- NOUVEAU SCHÉMA OPTIMISÉ
-- ========================================

-- Types de ronde (métadonnées uniquement)
CREATE TABLE IF NOT EXISTS ronde_types_new (
    id SERIAL PRIMARY KEY,
    nom VARCHAR(128) NOT NULL,
    description TEXT,
    config TEXT, -- JSON ou texte décrivant la structure de la ronde
    excel_path VARCHAR(255), -- chemin du fichier Excel associé
    actif BOOLEAN DEFAULT TRUE,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    date_creation TIMESTAMP DEFAULT NOW(),
    -- NOUVELLES COLONNES POUR MINIO
    excel_file_key VARCHAR(500), -- Clé MinIO pour le fichier Excel
    logo_key VARCHAR(500), -- Clé MinIO pour le logo
    version VARCHAR(20) DEFAULT '1.0', -- Version du fichier de configuration
    last_modified TIMESTAMP DEFAULT NOW()
);

-- Table pour stocker les images liées à un type de ronde (références MinIO)
CREATE TABLE IF NOT EXISTS ronde_images_new (
    id SERIAL PRIMARY KEY,
    type_ronde_id INTEGER REFERENCES ronde_types_new(id) ON DELETE CASCADE,
    etape_numero INTEGER, -- NULL pour le plan général, sinon numéro d'étape
    image_type VARCHAR(32), -- 'plan_general', 'plan_detaille', 'vue_3d', etc.
    filename VARCHAR(255),
    mime_type VARCHAR(64),
    -- NOUVELLE COLONNE POUR MINIO
    minio_key VARCHAR(500) NOT NULL, -- Clé MinIO pour l'image
    created_at TIMESTAMP DEFAULT NOW()
);

-- Table pour stocker les photos prises lors des rondes (références MinIO)
CREATE TABLE IF NOT EXISTS ronde_photos (
    id SERIAL PRIMARY KEY,
    ronde_id INTEGER NOT NULL REFERENCES rondes(id) ON DELETE CASCADE,
    etape_numero INTEGER,
    verification_numero INTEGER,
    filename VARCHAR(255) NOT NULL,
    mime_type VARCHAR(64) DEFAULT 'image/jpeg',
    -- NOUVELLE COLONNE POUR MINIO
    minio_key VARCHAR(500) NOT NULL, -- Clé MinIO pour la photo
    file_size BIGINT, -- Taille du fichier en bytes
    taken_at TIMESTAMP DEFAULT NOW(),
    uploaded_at TIMESTAMP DEFAULT NOW()
);

-- Table pour stocker les rapports PDF (références MinIO)
CREATE TABLE IF NOT EXISTS rapports_new (
    id SERIAL PRIMARY KEY,
    ronde_id INTEGER NOT NULL REFERENCES rondes(id) ON DELETE CASCADE,
    -- NOUVELLE COLONNE POUR MINIO
    minio_key VARCHAR(500) NOT NULL, -- Clé MinIO pour le PDF
    filename VARCHAR(255) NOT NULL,
    file_size BIGINT, -- Taille du fichier en bytes
    date_generation TIMESTAMP DEFAULT NOW(),
    meta TEXT -- Métadonnées JSON
);

-- ========================================
-- FONCTIONS UTILITAIRES
-- ========================================

-- Fonction pour générer une clé MinIO unique
CREATE OR REPLACE FUNCTION generate_minio_key(
    bucket_name TEXT,
    object_type TEXT,
    object_id INTEGER,
    filename TEXT
) RETURNS TEXT AS $$
BEGIN
    RETURN bucket_name || '/' || object_type || '/' || 
           EXTRACT(YEAR FROM NOW()) || '/' ||
           LPAD(EXTRACT(MONTH FROM NOW())::TEXT, 2, '0') || '/' ||
           object_id::TEXT || '_' || 
           EXTRACT(EPOCH FROM NOW())::BIGINT::TEXT || '_' ||
           filename;
END;
$$ LANGUAGE plpgsql;

-- Fonction pour mettre à jour last_modified
CREATE OR REPLACE FUNCTION update_last_modified()
RETURNS TRIGGER AS $$
BEGIN
    NEW.last_modified = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Trigger pour mettre à jour automatiquement last_modified
CREATE TRIGGER trigger_update_last_modified
    BEFORE UPDATE ON ronde_types_new
    FOR EACH ROW
    EXECUTE FUNCTION update_last_modified();

-- ========================================
-- INDEX POUR PERFORMANCE
-- ========================================

CREATE INDEX idx_ronde_types_actif ON ronde_types_new(actif);
CREATE INDEX idx_ronde_types_created_by ON ronde_types_new(created_by);
CREATE INDEX idx_ronde_images_type_ronde ON ronde_images_new(type_ronde_id);
CREATE INDEX idx_ronde_photos_ronde ON ronde_photos(ronde_id);
CREATE INDEX idx_ronde_photos_etape ON ronde_photos(etape_numero);
CREATE INDEX idx_rapports_ronde ON rapports_new(ronde_id);
CREATE INDEX idx_rapports_date ON rapports_new(date_generation);

-- ========================================
-- VUES UTILES
-- ========================================

-- Vue pour récupérer les types de ronde avec leurs métadonnées MinIO
CREATE OR REPLACE VIEW v_ronde_types_complete AS
SELECT 
    rt.*,
    u.nom as created_by_name,
    u.prenom as created_by_firstname,
    COUNT(ri.id) as nb_images,
    COUNT(r.id) as nb_rondes
FROM ronde_types_new rt
LEFT JOIN users u ON rt.created_by = u.id
LEFT JOIN ronde_images_new ri ON rt.id = ri.type_ronde_id
LEFT JOIN rondes r ON rt.id = r.type_id
GROUP BY rt.id, u.nom, u.prenom;

-- Vue pour récupérer les photos d'une ronde
CREATE OR REPLACE VIEW v_ronde_photos AS
SELECT 
    rp.*,
    r.id as ronde_id,
    rt.nom as type_ronde_nom
FROM ronde_photos rp
JOIN rondes r ON rp.ronde_id = r.id
JOIN ronde_types_new rt ON r.type_id = rt.id;

-- ========================================
-- COMMENTAIRES ET DOCUMENTATION
-- ========================================

COMMENT ON TABLE ronde_types_new IS 'Types de ronde avec références MinIO pour les fichiers';
COMMENT ON COLUMN ronde_types_new.excel_file_key IS 'Clé MinIO vers le fichier Excel de configuration';
COMMENT ON COLUMN ronde_types_new.logo_key IS 'Clé MinIO vers le logo du type de ronde';
COMMENT ON COLUMN ronde_types_new.version IS 'Version du fichier de configuration';

COMMENT ON TABLE ronde_images_new IS 'Images des types de ronde avec références MinIO';
COMMENT ON COLUMN ronde_images_new.minio_key IS 'Clé MinIO vers l''image stockée';

COMMENT ON TABLE ronde_photos IS 'Photos prises lors des rondes avec références MinIO';
COMMENT ON COLUMN ronde_photos.minio_key IS 'Clé MinIO vers la photo stockée';

COMMENT ON TABLE rapports_new IS 'Rapports PDF avec références MinIO';
COMMENT ON COLUMN rapports_new.minio_key IS 'Clé MinIO vers le PDF stocké'; 

-- Migration pour ajouter le support MinIO et BLOB aux rapports PDF
-- Exécuter sur la base de données PostgreSQL

-- Ajouter les nouvelles colonnes si elles n'existent pas
DO $$
BEGIN
    -- Ajout de la colonne nom_fichier si elle n'existe pas
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'rapports' AND column_name = 'nom_fichier') THEN
        ALTER TABLE rapports ADD COLUMN nom_fichier VARCHAR(255);
    END IF;
    
    -- Ajout de la colonne minio_key si elle n'existe pas
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'rapports' AND column_name = 'minio_key') THEN
        ALTER TABLE rapports ADD COLUMN minio_key VARCHAR(255);
    END IF;
    
    -- Ajout de la colonne contenu_pdf si elle n'existe pas
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'rapports' AND column_name = 'contenu_pdf') THEN
        ALTER TABLE rapports ADD COLUMN contenu_pdf BYTEA;
    END IF;
    
    -- Ajout de la colonne taille_bytes si elle n'existe pas
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'rapports' AND column_name = 'taille_bytes') THEN
        ALTER TABLE rapports ADD COLUMN taille_bytes INTEGER;
    END IF;
    
    RAISE NOTICE 'Migration des rapports PDF terminée avec succès';
END $$; 

-- Migration pour ajouter la colonne type_generation à la table rapports
-- Cette colonne permet de distinguer les PDF générés par html2pdf vs PDFDocument
ALTER TABLE rapports ADD COLUMN IF NOT EXISTS type_generation VARCHAR(50) DEFAULT 'pdfkit';

-- Mise à jour des enregistrements existants
UPDATE rapports SET type_generation = 'pdfkit' WHERE type_generation IS NULL;

-- Commentaire sur la colonne
COMMENT ON COLUMN rapports.type_generation IS 'Type de génération du PDF: pdfkit (PDFDocument) ou html2pdf'; 