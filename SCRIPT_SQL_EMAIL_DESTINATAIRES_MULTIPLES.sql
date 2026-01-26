-- ================================================================
-- SCRIPT SQL COMPLET - À EXÉCUTER DANS QUERY TOOL DE PGADMIN
-- ================================================================
-- Application de Ronde - Support Email Destinataires Multiples
-- ================================================================

-- 1. CRÉER LA TABLE EMAIL_CONFIGS SI ELLE N'EXISTE PAS
-- ================================================================
CREATE TABLE IF NOT EXISTS email_configs (
    id VARCHAR(50) PRIMARY KEY,
    email VARCHAR(255) UNIQUE NOT NULL,
    password VARCHAR(255) NOT NULL,
    destinataire VARCHAR(255) NOT NULL, -- Support destinataires multiples séparés par virgules
    nom VARCHAR(255),
    actif BOOLEAN DEFAULT true,
    date_creation TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    date_modification TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- 2. DONNER TOUS LES PRIVILÈGES À RONDES_USER
-- ================================================================
GRANT ALL PRIVILEGES ON TABLE email_configs TO rondes_user;

-- 3. DONNER LES PRIVILÈGES SUR TOUTES LES SÉQUENCES
-- ================================================================
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO rondes_user;

-- 4. DONNER LE PRIVILÈGE CREATE SUR LE SCHÉMA PUBLIC
-- ================================================================
GRANT CREATE ON SCHEMA public TO rondes_user;

-- 5. PRIVILÈGES PAR DÉFAUT POUR LES FUTURES TABLES
-- ================================================================
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO rondes_user;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO rondes_user;

-- 6. COMMENTAIRES POUR DOCUMENTATION
-- ================================================================
COMMENT ON TABLE email_configs IS 'Table pour stocker les configurations email de l''application de ronde - Support destinataires multiples séparés par virgules';
COMMENT ON COLUMN email_configs.destinataire IS 'Adresses email des destinataires séparées par des virgules (ex: email1@test.com, email2@test.com)';
COMMENT ON COLUMN email_configs.actif IS 'Indique si la configuration est active (true) ou désactivée (false) - suppression logique';

-- 7. INDEX POUR OPTIMISER LES PERFORMANCES
-- ================================================================
CREATE INDEX IF NOT EXISTS idx_email_configs_actif ON email_configs(actif);
CREATE INDEX IF NOT EXISTS idx_email_configs_email ON email_configs(email);
CREATE INDEX IF NOT EXISTS idx_email_configs_date_modification ON email_configs(date_modification);

-- 8. VÉRIFICATION DES PERMISSIONS ACCORDÉES
-- ================================================================
SELECT 
    grantee, 
    privilege_type,
    is_grantable
FROM information_schema.table_privileges 
WHERE table_name = 'email_configs'
ORDER BY grantee, privilege_type;

-- 9. VÉRIFICATION DE LA STRUCTURE DE LA TABLE
-- ================================================================
SELECT 
    column_name,
    data_type,
    character_maximum_length,
    is_nullable,
    column_default
FROM information_schema.columns 
WHERE table_name = 'email_configs'
ORDER BY ordinal_position;

-- 10. EXEMPLE D'INSERTION DE CONFIGURATION TEST (OPTIONNEL)
-- ================================================================
-- Décommentez les lignes suivantes pour insérer une configuration de test
/*
INSERT INTO email_configs (
    id, 
    email, 
    password, 
    destinataire, 
    nom, 
    actif
) VALUES (
    '1753262283584_test',
    'test@exemple.com',
    'mot_de_passe_test',
    'dest1@exemple.com, dest2@exemple.com, dest3@exemple.com',
    'Configuration Test Multi-Destinataires',
    true
) ON CONFLICT (email) DO NOTHING;
*/

-- 11. REQUÊTE POUR VÉRIFIER LE CONTENU DE LA TABLE
-- ================================================================
SELECT 
    id,
    email,
    destinataire,
    nom,
    actif,
    date_creation,
    date_modification
FROM email_configs
ORDER BY date_modification DESC;

-- 12. VÉRIFICATION FINALE DES DROITS RONDES_USER
-- ================================================================
SELECT 
    schemaname,
    tablename,
    tableowner,
    hasinserts,
    hasselects,
    hasupdates,
    hasdeletes
FROM pg_tables 
LEFT JOIN pg_user ON pg_tables.tableowner = pg_user.usename
WHERE tablename = 'email_configs';

-- ================================================================
-- FIN DU SCRIPT - TOUTES LES MODIFICATIONS APPLIQUÉES
-- ================================================================

-- RÉSUMÉ DES ACTIONS :
-- ✅ Table email_configs créée avec support destinataires multiples
-- ✅ Tous les privilèges accordés à rondes_user
-- ✅ Index créés pour optimiser les performances  
-- ✅ Commentaires ajoutés pour la documentation
-- ✅ Requêtes de vérification incluses

SELECT 'Script SQL appliqué avec succès - Support destinataires multiples activé !' AS message_confirmation;
