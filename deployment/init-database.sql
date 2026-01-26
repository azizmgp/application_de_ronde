-- ==========================================
-- SCHÉMA RÉEL DE LA BASE rondes_db
-- Exporté depuis votre base existante le 26/08/2025
-- ==========================================

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

-- Fonction pour générer les exports JSON vers l'IHM
CREATE FUNCTION public.generer_export_json_ronde(p_ronde_id integer) RETURNS jsonb
    LANGUAGE plpgsql
    AS $$
DECLARE
    v_ronde RECORD;
    v_mesures JSONB;
    v_export JSONB;
BEGIN
    -- Récupérer les informations de la ronde
    SELECT r.*, rt.nom as type_nom, u.nom as user_nom, u.prenom as user_prenom
    INTO v_ronde
    FROM rondes r
    JOIN ronde_types rt ON r.type_id = rt.id
    JOIN users u ON r.user_id = u.id
    WHERE r.id = p_ronde_id;
    
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Ronde non trouvée: %', p_ronde_id;
    END IF;
    
    -- Récupérer les mesures avec key_column
    SELECT jsonb_agg(
        jsonb_build_object(
            'etape', m.etape,
            'question', m.question,
            'valeur', m.valeur,
            'unite', m.unite,
            'key_column', m.key_column,
            'statut', m.statut,
            'observations', m.observations,
            'date_mesure', TO_CHAR(m.date_mesure, 'DD/MM/YYYY HH24:MI:SS'),
            'horodatage_precise', EXTRACT(EPOCH FROM m.date_mesure)
        )
    ) INTO v_mesures
    FROM mesures m
    WHERE m.ronde_id = p_ronde_id
    AND m.key_column IS NOT NULL;
    
    -- Construire l'export JSON final
    v_export := jsonb_build_object(
        'ronde_id', v_ronde.id,
        'type_ronde', v_ronde.type_nom,
        'operateur', jsonb_build_object(
            'nom', v_ronde.user_nom,
            'prenom', v_ronde.user_prenom
        ),
        'date_debut', TO_CHAR(v_ronde.date_debut, 'DD/MM/YYYY HH24:MI:SS'),
        'date_fin', TO_CHAR(v_ronde.date_fin, 'DD/MM/YYYY HH24:MI:SS'),
        'statut', v_ronde.statut,
        'mesures_comparaison', COALESCE(v_mesures, '[]'::jsonb),
        'export_timestamp', TO_CHAR(NOW(), 'DD/MM/YYYY HH24:MI:SS'),
        'version_format', '1.0'
    );
    
    RETURN v_export;
END;
$$;

SET default_tablespace = '';
SET default_table_access_method = heap;

-- Table des configurations email
CREATE TABLE public.email_configs (
    id character varying(50) NOT NULL,
    email character varying(255) NOT NULL,
    password character varying(255) NOT NULL,
    destinataire text NOT NULL,
    nom character varying(255),
    actif boolean DEFAULT true,
    date_creation timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    date_modification timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    provider character varying(50) DEFAULT 'gmail'::character varying
);

-- Table des exports pour comparaison IHM
CREATE TABLE public.exports_comparaison (
    id integer NOT NULL,
    ronde_id integer NOT NULL,
    json_data jsonb NOT NULL,
    date_export timestamp without time zone DEFAULT now(),
    statut character varying(32) DEFAULT 'en_attente'::character varying,
    chemin_fichier character varying(255),
    meta text
);

CREATE SEQUENCE public.exports_comparaison_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.exports_comparaison_id_seq OWNED BY public.exports_comparaison.id;

-- Table des logs système
CREATE TABLE public.logs (
    id integer NOT NULL,
    user_id integer,
    action character varying(128) NOT NULL,
    date timestamp without time zone DEFAULT now(),
    meta text
);

CREATE SEQUENCE public.logs_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.logs_id_seq OWNED BY public.logs.id;

-- Table des configurations de mesures
CREATE TABLE public.mesure_configs (
    id integer NOT NULL,
    type_ronde_id integer NOT NULL,
    etape integer,
    code character varying(64),
    question character varying(255),
    unite character varying(32),
    valeur_min numeric,
    valeur_max numeric,
    meta text,
    key_column character varying(128)
);


CREATE SEQUENCE public.mesure_configs_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.mesure_configs_id_seq OWNED BY public.mesure_configs.id;

-- Table des mesures effectuées
CREATE TABLE public.mesures (
    id integer NOT NULL,
    ronde_id integer NOT NULL,
    etape integer,
    type character varying(64),
    question character varying(255),
    valeur numeric,
    unite character varying(32),
    statut character varying(32),
    observations text,
    date_mesure timestamp without time zone DEFAULT now(),
    mesure_config_id integer,
    key_column character varying(128),
    verification character varying(64)
);

CREATE SEQUENCE public.mesures_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.mesures_id_seq OWNED BY public.mesures.id;

-- Table des rapports PDF
CREATE TABLE public.rapports (
    id integer NOT NULL,
    ronde_id integer NOT NULL,
    chemin_pdf character varying(255) NOT NULL,
    date_generation timestamp without time zone DEFAULT now(),
    meta text,
    chemin_minio text,
    nom_fichier character varying(255),
    minio_key character varying(255),
    contenu_pdf bytea,
    taille_bytes integer,
    type_generation character varying(50) DEFAULT 'pdfkit'::character varying,
    user_id integer,
    deleted_at timestamp without time zone
);

COMMENT ON COLUMN public.rapports.type_generation IS 'Type de génération du PDF: pdfkit (PDFDocument) ou html2pdf';
COMMENT ON COLUMN public.rapports.deleted_at IS 'Date de suppression logique (NULL = non supprimé, TIMESTAMP = supprimé logiquement)';

CREATE SEQUENCE public.rapports_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.rapports_id_seq OWNED BY public.rapports.id;

-- Table des ressources/fichiers
CREATE TABLE public.ressources (
    id integer NOT NULL,
    ronde_id integer,
    mesure_id integer,
    type character varying(64),
    path character varying(255) NOT NULL,
    meta text,
    date_ajout timestamp without time zone DEFAULT now()
);

CREATE SEQUENCE public.ressources_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.ressources_id_seq OWNED BY public.ressources.id;

-- Table des images de rondes
CREATE TABLE public.ronde_images (
    id integer NOT NULL,
    type_ronde_id integer,
    etape_numero integer,
    image_type character varying(32),
    filename character varying(255),
    minio_key character varying(255),
    created_at timestamp without time zone DEFAULT now(),
    meta text
);

CREATE SEQUENCE public.ronde_images_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.ronde_images_id_seq OWNED BY public.ronde_images.id;

-- Table des types de rondes
CREATE TABLE public.ronde_types (
    nom character varying(128) NOT NULL,
    description text,
    config text,
    excel_path character varying(255),
    actif boolean DEFAULT true,
    created_by integer,
    date_creation timestamp without time zone DEFAULT now(),
    excel_file bytea,
    minio_excel_key character varying(500),
    logo_path character varying(255),
    id integer NOT NULL
);

CREATE SEQUENCE public.ronde_types_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.ronde_types_id_seq OWNED BY public.ronde_types.id;

-- Table des rondes (PRINCIPALE)
CREATE TABLE public.rondes (
    id integer NOT NULL,
    user_id integer NOT NULL,
    type_id integer NOT NULL,
    date_debut timestamp without time zone NOT NULL,
    date_fin timestamp without time zone,
    statut character varying(32) DEFAULT 'en_cours'::character varying,
    commentaire text,
    id_lisible character varying(50),
    progression integer DEFAULT 0,
    heure_debut time without time zone,
    heure_fin time without time zone,
    derniere_etape integer,
    derniere_verification integer,
    verifications_data text,
    date_modification timestamp without time zone DEFAULT now(),
    rapport_valide boolean DEFAULT false,
    site character varying(255)
);

COMMENT ON COLUMN public.rondes.progression IS 'Pourcentage de progression de la ronde (0-100)';
COMMENT ON COLUMN public.rondes.heure_debut IS 'Heure de début de la ronde (format HH:MM)';
COMMENT ON COLUMN public.rondes.heure_fin IS 'Heure de fin de la ronde (format HH:MM)';
COMMENT ON COLUMN public.rondes.derniere_etape IS 'Numéro de la dernière étape visitée';
COMMENT ON COLUMN public.rondes.derniere_verification IS 'Numéro de la dernière vérification effectuée';
COMMENT ON COLUMN public.rondes.verifications_data IS 'Données JSON des vérifications sauvegardées';
COMMENT ON COLUMN public.rondes.date_modification IS 'Date de dernière modification de la ronde';

CREATE SEQUENCE public.rondes_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.rondes_id_seq OWNED BY public.rondes.id;

-- Table des utilisateurs
CREATE TABLE public.users (
    id integer NOT NULL,
    email character varying(128) NOT NULL,
    nom character varying(64) NOT NULL,
    prenom character varying(64) NOT NULL,
    password_hash character varying(255) NOT NULL,
    role character varying(32) DEFAULT 'user'::character varying NOT NULL,
    actif boolean DEFAULT true,
    date_creation timestamp without time zone DEFAULT now(),
    ronde_types integer[] DEFAULT '{}'::integer[]
);

CREATE SEQUENCE public.users_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.users_id_seq OWNED BY public.users.id;

-- Vues pour les rapports
CREATE VIEW public.v_rapports_actifs AS
 SELECT r.id,
    r.ronde_id,
    r.chemin_pdf,
    r.date_generation,
    r.meta,
    r.chemin_minio,
    r.nom_fichier,
    r.minio_key,
    r.contenu_pdf,
    r.taille_bytes,
    r.type_generation,
    r.user_id,
    r.deleted_at,
    rd.id_lisible AS ronde_id_lisible,
    u.email AS user_email,
    u.nom AS user_nom,
    u.prenom AS user_prenom
   FROM ((public.rapports r
     JOIN public.rondes rd ON ((r.ronde_id = rd.id)))
     LEFT JOIN public.users u ON ((r.user_id = u.id)))
  WHERE (r.deleted_at IS NULL);

COMMENT ON VIEW public.v_rapports_actifs IS 'Vue des rapports non supprimés (pour les utilisateurs standards)';

CREATE VIEW public.v_rapports_supprimes AS
 SELECT r.id,
    r.ronde_id,
    r.chemin_pdf,
    r.date_generation,
    r.meta,
    r.chemin_minio,
    r.nom_fichier,
    r.minio_key,
    r.contenu_pdf,
    r.taille_bytes,
    r.type_generation,
    r.user_id,
    r.deleted_at,
    rd.id_lisible AS ronde_id_lisible,
    u.email AS user_email,
    u.nom AS user_nom,
    u.prenom AS user_prenom
   FROM ((public.rapports r
     JOIN public.rondes rd ON ((r.ronde_id = rd.id)))
     LEFT JOIN public.users u ON ((r.user_id = u.id)))
  WHERE (r.deleted_at IS NOT NULL);

COMMENT ON VIEW public.v_rapports_supprimes IS 'Vue des rapports supprimés logiquement (pour les administrateurs)';

-- Configuration des valeurs par défaut pour les séquences
ALTER TABLE ONLY public.exports_comparaison ALTER COLUMN id SET DEFAULT nextval('public.exports_comparaison_id_seq'::regclass);
ALTER TABLE ONLY public.logs ALTER COLUMN id SET DEFAULT nextval('public.logs_id_seq'::regclass);
ALTER TABLE ONLY public.mesure_configs ALTER COLUMN id SET DEFAULT nextval('public.mesure_configs_id_seq'::regclass);
ALTER TABLE ONLY public.mesures ALTER COLUMN id SET DEFAULT nextval('public.mesures_id_seq'::regclass);
ALTER TABLE ONLY public.rapports ALTER COLUMN id SET DEFAULT nextval('public.rapports_id_seq'::regclass);
ALTER TABLE ONLY public.ressources ALTER COLUMN id SET DEFAULT nextval('public.ressources_id_seq'::regclass);
ALTER TABLE ONLY public.ronde_images ALTER COLUMN id SET DEFAULT nextval('public.ronde_images_id_seq'::regclass);
ALTER TABLE ONLY public.ronde_types ALTER COLUMN id SET DEFAULT nextval('public.ronde_types_id_seq'::regclass);
ALTER TABLE ONLY public.rondes ALTER COLUMN id SET DEFAULT nextval('public.rondes_id_seq'::regclass);
ALTER TABLE ONLY public.users ALTER COLUMN id SET DEFAULT nextval('public.users_id_seq'::regclass);

-- Contraintes et clés primaires
ALTER TABLE ONLY public.email_configs ADD CONSTRAINT email_configs_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.exports_comparaison ADD CONSTRAINT exports_comparaison_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.logs ADD CONSTRAINT logs_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.mesure_configs ADD CONSTRAINT mesure_configs_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.mesures ADD CONSTRAINT mesures_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.rapports ADD CONSTRAINT rapports_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.ressources ADD CONSTRAINT ressources_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.ronde_images ADD CONSTRAINT ronde_images_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.ronde_types ADD CONSTRAINT ronde_types_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.rondes ADD CONSTRAINT rondes_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.users ADD CONSTRAINT users_pkey PRIMARY KEY (id);

-- Contraintes d'unicité
ALTER TABLE ONLY public.rondes ADD CONSTRAINT unique_id_lisible UNIQUE (id_lisible);
ALTER TABLE ONLY public.users ADD CONSTRAINT users_email_key UNIQUE (email);

-- Index pour les performances
CREATE INDEX idx_rondes_id_lisible ON public.rondes USING btree (id_lisible);
CREATE INDEX idx_rondes_statut ON public.rondes USING btree (statut);
CREATE INDEX idx_rondes_date_debut ON public.rondes USING btree (date_debut);
CREATE INDEX idx_rondes_user_id ON public.rondes USING btree (user_id);
CREATE INDEX idx_mesures_ronde_id ON public.mesures USING btree (ronde_id);
CREATE INDEX idx_rapports_ronde_id ON public.rapports USING btree (ronde_id);

-- Clés étrangères
ALTER TABLE ONLY public.exports_comparaison ADD CONSTRAINT exports_comparaison_ronde_id_fkey FOREIGN KEY (ronde_id) REFERENCES public.rondes(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.mesures ADD CONSTRAINT mesures_ronde_id_fkey FOREIGN KEY (ronde_id) REFERENCES public.rondes(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.rapports ADD CONSTRAINT rapports_ronde_id_fkey FOREIGN KEY (ronde_id) REFERENCES public.rondes(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.rondes ADD CONSTRAINT rondes_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.rondes ADD CONSTRAINT rondes_type_id_fkey FOREIGN KEY (type_id) REFERENCES public.ronde_types(id);

-- Permissions pour l'utilisateur rondes_user
GRANT ALL ON TABLE public.email_configs TO rondes_user;
GRANT ALL ON TABLE public.exports_comparaison TO rondes_user;
GRANT ALL ON TABLE public.logs TO rondes_user;
GRANT ALL ON TABLE public.mesure_configs TO rondes_user;
GRANT ALL ON TABLE public.mesures TO rondes_user;
GRANT ALL ON TABLE public.rapports TO rondes_user;
GRANT ALL ON TABLE public.ressources TO rondes_user;
GRANT ALL ON TABLE public.ronde_images TO rondes_user;
GRANT ALL ON TABLE public.ronde_types TO rondes_user;
GRANT ALL ON TABLE public.rondes TO rondes_user;
GRANT ALL ON TABLE public.users TO rondes_user;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO rondes_user;

-- ==========================================
-- 👤 CRÉATION DU COMPTE ADMINISTRATEUR
-- ==========================================
-- Crée automatiquement un compte admin pour vous connecter à l'application
-- Script robuste avec vérifications multiples

-- Attendre un peu pour s'assurer que tout est prêt
SELECT pg_sleep(2);

-- Vérifier et créer l'utilisateur admin de manière robuste
DO $$
DECLARE
    table_exists boolean;
    user_exists boolean;
BEGIN
    -- Vérifier que la table users existe
    SELECT EXISTS (
        SELECT 1 FROM information_schema.tables 
        WHERE table_schema = 'public' AND table_name = 'users'
    ) INTO table_exists;
    
    IF table_exists THEN
        -- Vérifier si l'utilisateur admin existe déjà
        SELECT EXISTS (
            SELECT 1 FROM users WHERE email = 'admin@mgp.com'
        ) INTO user_exists;
        
        -- Insérer seulement si l'utilisateur n'existe pas
        IF NOT user_exists THEN
            INSERT INTO users (email, nom, prenom, password_hash, role)
            VALUES (
                'admin@mgp.com',                                -- Email du compte admin
                'Administrateur',                               -- Nom de famille
                'Système',                                      -- Prénom
                'mgpAdmin',                                     -- Mot de passe en clair = mgpAdmin
                'admin'                                         -- Rôle administrateur (tous les droits)
            );
            RAISE NOTICE 'Utilisateur admin créé avec succès';
        ELSE
            RAISE NOTICE 'Utilisateur admin existe déjà';
        END IF;
    ELSE
        RAISE WARNING 'Table users non trouvée, insertion admin ignorée';
    END IF;
EXCEPTION
    WHEN OTHERS THEN
        RAISE WARNING 'Erreur lors de la création de l''utilisateur admin: %', SQLERRM;
END $$;

-- 📋 TYPE DE RONDE PAR DÉFAUT
INSERT INTO ronde_types (nom, description, created_by)
VALUES (
    'Ronde Standard',
    'Type de ronde par défaut pour commencer',
    1
) ON CONFLICT DO NOTHING;

-- IDENTIFIANTS DE CONNEXION CRÉÉS:
-- Email: admin@compulab.com
-- Password: admin123 