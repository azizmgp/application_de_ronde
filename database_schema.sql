-- Schéma PostgreSQL cohérent et prêt pour ton application de ronde

-- Utilisateurs (authentification et rôles)
CREATE TABLE users (
    id SERIAL PRIMARY KEY,
    email VARCHAR(128) UNIQUE NOT NULL,           -- adresse email réelle
    nom VARCHAR(64) NOT NULL,                     -- nom de famille
    prenom VARCHAR(64) NOT NULL,                  -- prénom
    password_hash VARCHAR(255) NOT NULL,
    role VARCHAR(32) NOT NULL DEFAULT 'user',     -- 'admin' ou 'user'
    actif BOOLEAN DEFAULT TRUE,
    date_creation TIMESTAMP DEFAULT NOW()
);

-- Supprime la colonne username de la table users si elle existe
ALTER TABLE users DROP COLUMN IF EXISTS username;

-- Ajoute les colonnes manquantes à la table users si elle existe déjà :
ALTER TABLE users ADD COLUMN email VARCHAR(128) UNIQUE NOT NULL;
ALTER TABLE users ADD COLUMN nom VARCHAR(64) NOT NULL;
ALTER TABLE users ADD COLUMN prenom VARCHAR(64) NOT NULL;

-- Ajoute la colonne pour les droits d'accès aux types de ronde
ALTER TABLE users ADD COLUMN IF NOT EXISTS ronde_types INTEGER[] DEFAULT '{}'::INTEGER[];

-- Types de ronde (définis par les admins)
CREATE TABLE ronde_types (
    id SERIAL PRIMARY KEY,
    nom VARCHAR(128) NOT NULL,
    description TEXT,
    config TEXT, -- JSON ou texte décrivant la structure de la ronde
    excel_path VARCHAR(255), -- chemin du fichier Excel associé
    actif BOOLEAN DEFAULT TRUE,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    date_creation TIMESTAMP DEFAULT NOW(),
    excel_file bytea
);

-- Ajoute la colonne excel_file si elle n'existe pas déjà (pour stockage du fichier Excel en base)
ALTER TABLE ronde_types ADD COLUMN IF NOT EXISTS excel_file bytea;

-- Rondes (sessions réalisées par les utilisateurs)
CREATE TABLE rondes (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    type_id INTEGER NOT NULL REFERENCES ronde_types(id) ON DELETE RESTRICT,
    date_debut TIMESTAMP NOT NULL,
    date_fin TIMESTAMP,
    statut VARCHAR(32) DEFAULT 'en_cours',
    commentaire TEXT
);

-- Ajouter la colonne id_lisible pour les IDs lisibles comme A-0226
ALTER TABLE rondes ADD COLUMN IF NOT EXISTS id_lisible VARCHAR(32) UNIQUE;

-- Mesures (valeurs relevées lors des rondes)
CREATE TABLE mesures (
    id SERIAL PRIMARY KEY,
    ronde_id INTEGER NOT NULL REFERENCES rondes(id) ON DELETE CASCADE,
    etape INTEGER,
    type VARCHAR(64),
    question VARCHAR(255),
    valeur NUMERIC,
    unite VARCHAR(32),
    statut VARCHAR(32),
    observations TEXT,
    date_mesure TIMESTAMP DEFAULT NOW(),
    mesure_config_id INTEGER REFERENCES mesure_configs(id)
);

-- Ajouter la colonne key_column pour les exports JSON
ALTER TABLE mesures ADD COLUMN IF NOT EXISTS key_column VARCHAR(128);

-- Rapports PDF générés (un rapport par ronde)
CREATE TABLE rapports (
    id SERIAL PRIMARY KEY,
    ronde_id INTEGER NOT NULL REFERENCES rondes(id) ON DELETE CASCADE,
    chemin_pdf VARCHAR(255) NOT NULL,
    date_generation TIMESTAMP DEFAULT NOW(),
    meta TEXT
);

-- Ressources (fichiers annexes, images, documents, etc.)
CREATE TABLE ressources (
    id SERIAL PRIMARY KEY,
    ronde_id INTEGER REFERENCES rondes(id) ON DELETE CASCADE,
    mesure_id INTEGER REFERENCES mesures(id) ON DELETE CASCADE,
    type VARCHAR(64),           -- exemple: 'photo', 'pdf', 'annexe'
    path VARCHAR(255) NOT NULL, -- chemin du fichier sur le disque ou le réseau
    meta TEXT,
    date_ajout TIMESTAMP DEFAULT NOW()
);

-- Logs (journalisation des actions)
CREATE TABLE logs (
    id SERIAL PRIMARY KEY,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    action VARCHAR(128) NOT NULL,
    date TIMESTAMP DEFAULT NOW(),
    meta TEXT
);

-- Table pour stocker la configuration des mesures attendues pour chaque type de ronde (importée du fichier Excel)
CREATE TABLE mesure_configs (
    id SERIAL PRIMARY KEY,
    type_ronde_id INTEGER NOT NULL REFERENCES ronde_types(id) ON DELETE CASCADE,
    etape INTEGER,
    code VARCHAR(64),              -- identifiant unique de la mesure (ex: "TEMP_MOTEUR")
    question VARCHAR(255),         -- libellé/question de la mesure
    unite VARCHAR(32),
    valeur_min NUMERIC,            -- valeur minimale attendue (optionnel)
    valeur_max NUMERIC,            -- valeur maximale attendue (optionnel)
    meta TEXT                      -- autres infos (JSON/text)
);

-- Ajouter la colonne key_column pour les exports JSON
ALTER TABLE mesure_configs ADD COLUMN IF NOT EXISTS key_column VARCHAR(128);

-- Table pour stocker toutes les images liées à un type de ronde (plan général et images d'étape)
CREATE TABLE IF NOT EXISTS ronde_images (
    id SERIAL PRIMARY KEY,
    type_ronde_id INTEGER REFERENCES ronde_types(id) ON DELETE CASCADE,
    etape_numero INTEGER, -- NULL pour le plan général, sinon numéro d'étape
    image_type VARCHAR(32), -- 'plan_general', 'plan_detaille', 'vue_3d', etc.
    filename VARCHAR(255),
    minio_key VARCHAR(255), -- Clé de l'objet dans MinIO
    meta TEXT, -- Métadonnées JSON (ordre, total, etc.)
    created_at TIMESTAMP DEFAULT NOW()
);

-- Table pour stocker les exports JSON de comparaison
CREATE TABLE IF NOT EXISTS exports_comparaison (
    id SERIAL PRIMARY KEY,
    ronde_id INTEGER NOT NULL REFERENCES rondes(id) ON DELETE CASCADE,
    json_data TEXT NOT NULL,
    chemin_fichier VARCHAR(255),
    statut VARCHAR(32) DEFAULT 'en_attente',
    date_creation TIMESTAMP DEFAULT NOW()
);

-- Index utiles
CREATE INDEX idx_mesures_ronde_id ON mesures(ronde_id);
CREATE INDEX idx_rapports_ronde_id ON rapports(ronde_id);
CREATE INDEX idx_logs_user_id ON logs(user_id);
CREATE INDEX idx_ressources_ronde_id ON ressources(ronde_id);
CREATE INDEX idx_ressources_mesure_id ON ressources(mesure_id);
CREATE INDEX idx_ressources_ronde_id ON ressources(ronde_id);
CREATE INDEX idx_ressources_mesure_id ON ressources(mesure_id);
CREATE INDEX idx_logs_user_id ON logs(user_id);

-- Pour la gestion des utilisateurs par l'admin, la table users est déjà adaptée.
-- Ajoute un index utile pour la recherche rapide par email :
CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);

-- (Rappel de la logique, pas du SQL à exécuter)

-- Pour récupérer la structure des mesures à partir du fichier Excel :
-- 1. Lorsqu'un admin importe un fichier Excel pour un type de ronde :
--    - L'application lit la feuille des mesures (via XLSX ou autre librairie JS).
--    - Pour chaque ligne (mesure attendue) du fichier Excel :
--        - Récupère : etape, code, question, unité, valeur_min, valeur_max, etc.
--        - Insère une ligne dans la table mesure_configs avec ces valeurs et le type_ronde_id correspondant.
-- 2. Ainsi, la structure de la ronde (toutes les mesures attendues) est stockée en base et liée au type de ronde.
-- 3. Lors de la saisie d'une ronde, tu peux lier chaque mesure saisie à la config correspondante (via code ou mesure_config_id).

-- Exemple de pseudo-code JS côté Electron :
/*
const XLSX = require('xlsx');
const workbook = XLSX.readFile('chemin/vers/fichier.xlsx');
const sheet = workbook.Sheets['Mesures'];
const mesures = XLSX.utils.sheet_to_json(sheet);

for (const mesure of mesures) {
    // Extrait les champs nécessaires
    const { etape, code, question, unite, valeur_min, valeur_max } = mesure;
    // Insère dans la table mesure_configs
    await pgClient.query(
        'INSERT INTO mesure_configs (type_ronde_id, etape, code, question, unite, valeur_min, valeur_max) VALUES ($1, $2, $3, $4, $5, $6, $7)',
        [typeRondeId, etape, code, question, unite, valeur_min, valeur_max]
    );
}
*/
