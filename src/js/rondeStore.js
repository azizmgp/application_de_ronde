/**
 * Store centralisé pour les données de ronde
 * Optimise les performances en gardant toutes les données en mémoire
 * Évite les rechargements répétés de fichiers Excel et images
 */

// Fonction utilitaire pour obtenir une date ISO locale (YYYY-MM-DDTHH:MM:SS)
function getLocalISOString() {
    const now = new Date();
    // Utiliser l'heure locale sans timezone offset
    const localDate = now.toLocaleDateString('en-CA'); // Format YYYY-MM-DD
    const localTime = now.toLocaleTimeString('en-GB', { 
        hour12: false, 
        hour: '2-digit', 
        minute: '2-digit', 
        second: '2-digit'
    });
    return `${localDate}T${localTime}`;
}

class RondeStore {
    constructor() {
        this.reset();
        this.performanceMetrics = {
            loadTimes: {},
            cacheHits: 0,
            cacheMisses: 0
        };
    }

    /**
     * Réinitialise le store
     */
    reset() {
        this.data = {
            // Données Excel parsées
            excelData: {
                etapes: [],
                verifications: {},
                config: {},
                workbook: null
            },
            
            // Images en cache (base64)
            images: {
                planGeneral: null,
                etapes: new Map(), // Map<numero, {plan: base64, vue3d: base64}>
                verifications: new Map() // Map<etape_verif, base64>
            },
            
            // Métadonnées
            metadata: {
                typeRondeId: null,
                rondeId: null,
                typeRonde: null,
                site: null,
                lastUpdate: null,
                isLoaded: false
            },

            // Cache des données de vérification
            verificationData: new Map(), // Map<etape_verif, data>
            
            // Cache des réponses utilisateur
            userResponses: new Map() // Map<etape_verif_question, response>
        };

        console.log('[RONDE STORE] Store réinitialisé');
    }

    /**
     * Initialise le store avec les données d'une ronde
     */
    async initialize(rondeConfig) {
        const startTime = performance.now();
        
        try {
            console.log('[RONDE STORE] Initialisation avec config:', rondeConfig);
            
            // Stocker les métadonnées
            this.data.metadata = {
                typeRondeId: rondeConfig.typeRondeId,
                rondeId: rondeConfig.rondeId,
                typeRonde: rondeConfig.typeRonde,
                site: rondeConfig.site,
                lastUpdate: new Date(),
                isLoaded: false
            };

            // Charger les données Excel si fournies
            if (rondeConfig.excelData) {
                // Données déjà parsées par le processus principal
                await this.loadParsedExcelData(rondeConfig.excelData);
            } else if (rondeConfig.excelBuffer) {
                // Buffer Excel à parser (fallback legacy)
                await this.loadExcelData(rondeConfig.excelBuffer);
            }

            // Charger les images en arrière-plan
            this.preloadImages();

            this.data.metadata.isLoaded = true;
            
            const loadTime = performance.now() - startTime;
            this.performanceMetrics.loadTimes.initialization = loadTime;
            
            console.log(`[RONDE STORE] Initialisation terminée en ${loadTime.toFixed(2)}ms`);
            
            return true;
        } catch (error) {
            console.error('[RONDE STORE] Erreur lors de l\'initialisation:', error);
            return false;
        }
    }

    /**
     * Charge les données Excel déjà parsées par le processus principal
     */
    async loadParsedExcelData(parsedData) {
        const startTime = performance.now();
        
        try {
            console.log('[RONDE STORE] Chargement des données Excel pré-parsées');
            
            // Charger les données déjà parsées
            this.data.excelData.etapes = parsedData.etapes || [];
            this.data.excelData.verifications = parsedData.verifications || {};
            this.data.excelData.config = parsedData.config || {};
            
            const loadTime = performance.now() - startTime;
            this.performanceMetrics.loadTimes.excelParsing = loadTime;
            
            console.log(`[RONDE STORE] Données Excel pré-parsées chargées en ${loadTime.toFixed(2)}ms`);
            console.log(`[RONDE STORE] ${this.data.excelData.etapes.length} étapes chargées`);
            console.log(`[RONDE STORE] ${Object.keys(this.data.excelData.verifications).length} groupes de vérifications chargés`);
            
        } catch (error) {
            console.error('[RONDE STORE] Erreur lors du chargement des données pré-parsées:', error);
            throw error;
        }
    }

    /**
     * Charge et parse les données Excel (LEGACY - à éviter côté rendu)
     */
    async loadExcelData(excelBuffer) {
        const startTime = performance.now();
        
        try {
            console.warn('[RONDE STORE] Utilisation du parsing Excel côté rendu (legacy mode)');
            
            // Vérifier si XLSX est disponible
            let XLSX;
            try {
                XLSX = require('xlsx');
            } catch (error) {
                console.error('[RONDE STORE] XLSX non disponible côté rendu, utilisez loadParsedExcelData');
                throw new Error('Le parsing Excel côté rendu n\'est pas supporté. Utilisez le processus principal.');
            }
            
            const buffer = Buffer.from(excelBuffer, 'base64');
            const workbook = XLSX.read(buffer, { type: 'buffer' });
            
            // Parser les étapes
            const etapesSheet = this.findSheet(workbook, 'Etapes');
            if (etapesSheet) {
                const rawEtapes = XLSX.utils.sheet_to_json(etapesSheet, { defval: "" });
                this.data.excelData.etapes = rawEtapes
                    .map(etape => {
                        const numero = etape.numero || etape.Numéro || etape['Numéro'] || etape['numero'] || etape['NUMERO'];
                        const titre = etape.titre || etape.Titre || etape['Titre'] || etape['titre'] || etape['TITRE'];
                        return {
                            numero: Number(numero),
                            titre: titre,
                            image: etape.image_plan || etape.image || '',
                            image3d: etape.image_equipement || etape.image_3d || ''
                        };
                    })
                    .filter(etape => etape.numero && etape.titre);
                console.log('[RONDE STORE] Étapes chargées (après mapping tolérant):', this.data.excelData.etapes);
            }

            // Parser les vérifications
            const verificationsSheet = this.findSheet(workbook, 'Verifications');
            if (verificationsSheet) {
                const rawVerifications = XLSX.utils.sheet_to_json(verificationsSheet, { defval: "" });
                this.data.excelData.verifications = this.parseVerifications(rawVerifications);
            }

            // Parser la configuration
            const configSheet = this.findSheet(workbook, 'Configuration');
            if (configSheet) {
                const rawConfig = XLSX.utils.sheet_to_json(configSheet);
                this.data.excelData.config = rawConfig.reduce((acc, item) => {
                    acc[item.Parametre] = item.Valeur;
                    return acc;
                }, {});
            }

            this.data.excelData.workbook = workbook;
            
            const loadTime = performance.now() - startTime;
            this.performanceMetrics.loadTimes.excelParsing = loadTime;
            
            console.log(`[RONDE STORE] Données Excel chargées en ${loadTime.toFixed(2)}ms`);
            
        } catch (error) {
            console.error('[RONDE STORE] Erreur lors du parsing Excel:', error);
            throw error;
        }
    }

    /**
     * Parse les vérifications depuis les données Excel
     */
    parseVerifications(rawVerifications) {
        const verifications = {};
        
        rawVerifications.forEach(verif => {
            const etapeNum = Number(verif.etape_numero);
            const verifNum = Number(verif.verification_numero);

            if (!etapeNum || !verifNum) return;

            if (!verifications[etapeNum]) {
                verifications[etapeNum] = {};
            }
            if (!verifications[etapeNum][verifNum]) {
                verifications[etapeNum][verifNum] = {
                    verification_numero: verifNum,
                    titre: verif.titre || `Vérification ${verifNum}`,
                    questionsList: []
                };
            }

            let type, options;
            if (verif.mesure) {
                type = 'mesure';
                // Détecter si plusieurs unités sont proposées (séparées par point-virgule)
                const uniteStr = verif.unite || '';
                const unites = uniteStr.includes(';') 
                    ? uniteStr.split(';').map(u => u.trim()).filter(u => u.length > 0)
                    : (uniteStr ? [uniteStr] : []);
                options = { 
                    unite: uniteStr,
                    unites: unites,
                    multipleUnites: unites.length > 1
                };
            } else if (verif.commentaire) {
                type = 'commentaire';
                options = {};
            } else if (verif.choix) {
                type = 'choix';
                options = { choix: verif.choix.split(';').map(c => c.trim()) };
            } else if (verif.titre && !(verif.mesure || verif.choix || (verif.commentaire && String(verif.commentaire).trim()))) {
                type = 'texte_seul';
                options = {};
            } else {
                return;
            }

            // Détecter chemin photo point de contrôle (tolérance sur les noms de colonnes)
            let photoPointPath = null;
            try {
                const normalize = k => (k || '').toString().trim().toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g,'');
                let raw = verif.photo_point_de_controle || verif.Photo_point_de_controle || verif.photoPointDeControle || verif.PHOTO_POINT_DE_CONTROLE;
                if (!raw) {
                    for (const key of Object.keys(verif)) {
                        const nk = normalize(key);
                        if (nk.includes('photo') && nk.includes('point') && verif[key] && typeof verif[key] === 'string') {
                            raw = verif[key];
                            break;
                        }
                    }
                }
                if (raw && typeof raw === 'string') {
                    const trimmed = raw.trim();
                    if (trimmed) photoPointPath = trimmed; // résolution absolue laissée au client (verification.js)
                }
            } catch(e) {
                console.warn('[RONDE STORE] Erreur détection photo point:', e);
            }

            // ====== Support conditionnel (condition_cle / afficher_si_cle / afficher_si_valeur) ======
            const norm = (s) => (s || '').toString().trim().toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g,'');
            // Build a tolerant map of columns for this row
            const map = {}; Object.keys(verif).forEach(k => { map[norm(k)] = verif[k]; });
            const getField = (aliases) => {
                for (const a of aliases) { const v = map[norm(a)]; if (v !== undefined && v !== null && v !== '') return v; }
                return '';
            };
            const conditionCleRaw = getField(['condition_cle','conditioncle','condition_key','conditionkey','cle_condition']);
            const showIfCleRaw   = getField(['afficher_si_cle','affichersicle','show_if_key','showifkey','affichersi_cle']);
            const showIfValRaw   = getField(['afficher_si_valeur','affichersivaleur','show_if_value','showifvalue','valeur_condition']);
            const signatureFinRaw = getField(['signature_fin','signature_fin_verification','signaturefin']);
            if (signatureFinRaw && String(signatureFinRaw).toLowerCase().match(/^(oui|1|true|x|o|y)$/)) {
                verifications[etapeNum][verifNum].signatureRequired = true;
            }
            const conditionKey = (conditionCleRaw || '').toString().trim() || null;
            let showIf = null;
            if (showIfCleRaw && showIfValRaw) {
                const key = (showIfCleRaw || '').toString().trim();
                const rawVal = (showIfValRaw || '').toString().trim();
                const values = rawVal ? rawVal.split('|').map(v => v.trim()).filter(Boolean) : [];
                if (key && values.length > 0) showIf = { key, values };
            }

            const questionObj = {
                numero: verif.question_numero,
                titre: verif.titre,
                type: type,
                options: options,
                key_column: verif.key_column || verif.Key_column || null,
                photoPointPath,
                conditionKey,
                showIf,
                // suppression displayNumero: on revient au système auto hiérarchique
            };
            verifications[etapeNum][verifNum].questionsList.push(questionObj);
            if (conditionKey || showIf) {
                try { console.debug('[RONDE STORE][COND]', { etape: etapeNum, verif: verifNum, q: verif.question_numero, conditionKey, showIf }); } catch(_) {}
            }
            if (conditionKey) {
                verifications[etapeNum][verifNum].__conditions = verifications[etapeNum][verifNum].__conditions || {};
                verifications[etapeNum][verifNum].__conditions[conditionKey] = verif.question_numero;
            }
        });

        return verifications;
    }

    /**
     * Précharge les images en arrière-plan
     */
    async preloadImages() {
        try {
            const invoke = (ch, ...args) => (window.electron && window.electron.invoke)
                ? window.electron.invoke(ch, ...args)
                : Promise.reject(new Error('API IPC indisponible'));
            // Charger le plan général (image configurée dans Excel)
            if (this.data.metadata.typeRondeId) {
                const planGeneralResult = await invoke('get-plan-general-image', this.data.metadata.typeRondeId);
                if (planGeneralResult && planGeneralResult.success && planGeneralResult.base64) {
                    this.data.images.planGeneral = `data:${planGeneralResult.mimeType};base64,${planGeneralResult.base64}`;
                }
            }

            // Charger les images des étapes (plan + vue 3D) sans condition restrictive
            for (const etape of this.data.excelData.etapes) {
                const etapeNum = etape.numero;
                if (!etapeNum && etapeNum !== 0) continue;
                let entry = this.data.images.etapes.get(etapeNum) || {};

                // Plan détaillé
                try {
                    const planRes = await invoke('get-ronde-image', {
                        typeRondeId: this.data.metadata.typeRondeId,
                        etapeNumero: etapeNum,
                        imageType: 'plan_detaille'
                    });
                    if (planRes && planRes.success && planRes.base64) {
                        entry.plan = `data:${planRes.mimeType};base64,${planRes.base64}`;
                        console.debug(`[RONDE STORE][IMG] Plan détaillé préchargé pour étape ${etapeNum}`);
                    }
                } catch (e) {
                    console.warn(`[RONDE STORE] Plan détaillé non chargé (étape ${etapeNum}):`, e.message);
                }

                // Vue 3D
                try {
                    const vue3dRes = await invoke('get-ronde-image', {
                        typeRondeId: this.data.metadata.typeRondeId,
                        etapeNumero: etapeNum,
                        imageType: 'vue_3d'
                    });
                    if (vue3dRes && vue3dRes.success && vue3dRes.base64) {
                        entry['3d'] = `data:${vue3dRes.mimeType};base64,${vue3dRes.base64}`;
                        console.debug(`[RONDE STORE][IMG] Vue 3D préchargée pour étape ${etapeNum}`);
                    }
                } catch (e) {
                    // Silencieux si pas de 3D configurée
                }

                if (Object.keys(entry).length > 0) {
                    this.data.images.etapes.set(etapeNum, entry);
                }
            }
            
            console.log('[RONDE STORE] Préchargement des images terminé');
            
        } catch (error) {
            console.error('[RONDE STORE] Erreur lors du préchargement des images:', error);
        }
    }

    /**
     * Trouve une feuille Excel par nom (insensible à la casse)
     */
    findSheet(workbook, sheetName) {
        const normalizeSheetName = name => (name || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        const normalizedNameToFind = normalizeSheetName(sheetName);
        const foundSheetName = workbook.SheetNames.find(name => normalizeSheetName(name) === normalizedNameToFind);
        return foundSheetName ? workbook.Sheets[foundSheetName] : null;
    }

    // ===== API PUBLIQUE =====

    /**
     * Récupère une étape par numéro
     */
    getEtape(numero) {
        this.performanceMetrics.cacheHits++;
        return this.data.excelData.etapes.find(e => e.numero === numero);
    }

    /**
     * Récupère toutes les étapes
     */
    getEtapes() {
        this.performanceMetrics.cacheHits++;
        return this.data.excelData.etapes;
    }

    /**
     * Récupère les vérifications d'une étape
     */
    getVerifs(etapeNumero) {
        this.performanceMetrics.cacheHits++;
        return this.data.excelData.verifications[etapeNumero] || {};
    }

    /**
     * Récupère toutes les vérifications possibles d'une étape (depuis la structure de l'étape)
     * Utile pour calculer le total des vérifications, indépendamment de ce qui est sauvegardé
     */
    getAllVerifsForEtape(etapeNumero) {
        this.performanceMetrics.cacheHits++;
        const etape = this.data.excelData.etapes.find(e => e.numero === etapeNumero);
        if (etape && etape.verifications && Array.isArray(etape.verifications)) {
            // Convertir le tableau en objet pour cohérence avec getVerifs()
            const verifsObj = {};
            etape.verifications.forEach((verif, index) => {
                verifsObj[index + 1] = verif; // Numérotation à partir de 1
            });
            return verifsObj;
        }
        return {};
    }

    /**
     * Récupère une vérification spécifique
     */
    getVerif(etapeNumero, verifNumero) {
        this.performanceMetrics.cacheHits++;
        const etapeVerifs = this.data.excelData.verifications[etapeNumero];
        return etapeVerifs ? etapeVerifs[verifNumero] : null;
    }

    /**
     * Récupère l'image du plan général
     */
    getPlanGeneralImage() {
        this.performanceMetrics.cacheHits++;
        return this.data.images.planGeneral;
    }

    /**
     * Récupère l'image d'une étape
     */
    getEtapeImage(etapeNumero, type = 'plan') {
        this.performanceMetrics.cacheHits++;
        const etapeImages = this.data.images.etapes.get(etapeNumero);
        return etapeImages ? etapeImages[type] : null;
    }

    /**
     * Récupère la configuration
     */
    getConfig() {
        this.performanceMetrics.cacheHits++;
        return this.data.excelData.config;
    }

    /**
     * Récupère les métadonnées
     */
    getMetadata() {
        return this.data.metadata;
    }

    /**
     * Stocke les données de vérification
     */
    setVerificationData(etapeNumero, verifNumero, data) {
        const key = `${etapeNumero}_${verifNumero}`;
        this.data.verificationData.set(key, data);
    }

    /**
     * Récupère les données de vérification
     */
    getVerificationData(etapeNumero, verifNumero) {
        const key = `${etapeNumero}_${verifNumero}`;
        return this.data.verificationData.get(key);
    }

    /**
     * Stocke une réponse utilisateur
     */
    setUserResponse(etapeNumero, verifNumero, questionNumero, response) {
        const key = `${etapeNumero}_${verifNumero}_${questionNumero}`;
        this.data.userResponses.set(key, response);
    }

    /**
     * Récupère une réponse utilisateur
     */
    getUserResponse(etapeNumero, verifNumero, questionNumero) {
        const key = `${etapeNumero}_${verifNumero}_${questionNumero}`;
        return this.data.userResponses.get(key);
    }

    /**
     * Récupère toutes les réponses utilisateur
     */
    getAllUserResponses() {
        const responses = {};
        for (const [key, value] of this.data.userResponses) {
            responses[key] = value;
        }
        return responses;
    }

    /**
     * Vérifie si le store est initialisé
     */
    isReady() {
        return this.data.metadata.isLoaded;
    }

    /**
     * Récupère les métriques de performance
     */
    getPerformanceMetrics() {
        return {
            ...this.performanceMetrics,
            cacheHitRate: this.performanceMetrics.cacheHits / (this.performanceMetrics.cacheHits + this.performanceMetrics.cacheMisses) * 100
        };
    }

    /**
     * Exporte toutes les données pour sauvegarde
     */
    exportData() {
        return {
            metadata: this.data.metadata,
            verificationData: Object.fromEntries(this.data.verificationData),
            userResponses: Object.fromEntries(this.data.userResponses),
            performanceMetrics: this.performanceMetrics
        };
    }

    /**
     * Importe des données sauvegardées
     */
    importData(data) {
        if (data.metadata) {
            this.data.metadata = { ...this.data.metadata, ...data.metadata };
        }
        if (data.verificationData) {
            this.data.verificationData = new Map(Object.entries(data.verificationData));
        }
        if (data.userResponses) {
            this.data.userResponses = new Map(Object.entries(data.userResponses));
        }
        if (data.performanceMetrics) {
            this.performanceMetrics = { ...this.performanceMetrics, ...data.performanceMetrics };
        }
    }

    /**
     * 🚀 OPTIMISATION PHASE 2 : Export complet pour rapport instantané
     * Exporte TOUTES les données nécessaires au rapport en une seule fois
     */
    exportForRapport(rondeId) {
        const startTime = performance.now();
        console.log(`🚀 [RAPPORT EXPORT] Génération des données de rapport optimisées...`);
        
        try {
            // 1. Utiliser les données actuelles du store au lieu du localStorage
            const ronde = {
                id: rondeId,
                idLisible: rondeId,
                dateDebut: localStorage.getItem('rondeActuelleDateDebut') || getLocalISOString(),
                dateFin: getLocalISOString(),
                heureFin: new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }),
                statut: 'terminee',
                progression: 100,
                utilisateur: JSON.parse(localStorage.getItem('user') || '{}'),
                typeRonde: JSON.parse(localStorage.getItem('rondeActuelleType') || '{}'),
                site: localStorage.getItem('rondeActuelleSite') || 'Site par défaut'
            };

            // 2. Collecter TOUTES les vérifications depuis localStorage
            const verificationsData = {};
            const photosParVerif = {};
            
            // Récupérer les vérifications depuis le localStorage actuel
            const allVerifications = JSON.parse(localStorage.getItem('verifications') || '{}');
            const rondeVerifications = allVerifications[rondeId] || {};
            
            // Convertir le format des vérifications
            Object.keys(rondeVerifications).forEach(etapeKey => {
                const etapeNum = parseInt(etapeKey);
                const etapeVerifications = rondeVerifications[etapeKey] || {};
                
                Object.keys(etapeVerifications).forEach(verifKey => {
                    const verifNum = parseInt(verifKey);
                    const verifData = etapeVerifications[verifKey];
                    
                    if (!verificationsData[etapeNum]) {
                        verificationsData[etapeNum] = {};
                    }
                    verificationsData[etapeNum][verifNum] = verifData;
                    
                    // Collecter les photos
                    if (verifData.photos && verifData.photos.length > 0) {
                        if (!photosParVerif[etapeNum]) {
                            photosParVerif[etapeNum] = {};
                        }
                        photosParVerif[etapeNum][verifNum] = verifData.photos;
                    }
                });
            });

            // 3. Calculer les statistiques globales
            let totalVerifications = 0;
            let verificationsCompletes = 0;
            let verificationsEnCours = 0;
            let verificationsPassees = 0;
            
            for (const etapeNum in verificationsData) {
                for (const verifNum in verificationsData[etapeNum]) {
                    const verif = verificationsData[etapeNum][verifNum];
                    totalVerifications++;
                    
                    switch (verif.status) {
                        case 'completed':
                            verificationsCompletes++;
                            break;
                        case 'in-progress':
                            verificationsEnCours++;
                            break;
                        case 'skipped':
                            verificationsPassees++;
                            break;
                    }
                }
            }

            // 4. Exporter les données complètes
            const rapportData = {
                // Métadonnées de génération
                timestamp: new Date().toISOString(),
                rondeId: rondeId,
                genereEn: performance.now() - startTime,
                
                // Informations de la ronde
                ronde: {
                    id: ronde.id,
                    idLisible: ronde.idLisible || `R-${rondeId.slice(-4)}`,
                    dateDebut: ronde.dateDebut,
                    dateFin: ronde.dateFin,
                    heureFin: ronde.heureFin,
                    statut: ronde.statut,
                    progression: ronde.progression,
                    utilisateur: JSON.parse(localStorage.getItem('user') || '{}'),
                    typeRonde: JSON.parse(localStorage.getItem('rondeActuelleType') || '{}'),
                    site: localStorage.getItem('rondeActuelleSite') || 'Site par défaut'
                },
                
                // Configuration Excel (étapes et vérifications attendues)
                configuration: {
                    etapes: this.getEtapes(),
                    verifications: this.data.excelData.verifications,
                    config: this.getConfig()
                },
                
                // Configuration Excel complète avec conditions pour la numérotation PDF
                excelData: this.data.excelData,
                
                // Données de vérifications complétées
                verifications: verificationsData,
                
                // Photos par vérification
                photos: photosParVerif,
                
                // Images des étapes (pré-chargées)
                images: {
                    planGeneral: this.getPlanGeneralImage(),
                    etapes: Object.fromEntries(this.data.images.etapes)
                },
                
                // Statistiques globales
                statistiques: {
                    totalVerifications,
                    verificationsCompletes,
                    verificationsEnCours,
                    verificationsPassees,
                    tauxCompletion: totalVerifications > 0 ? Math.round((verificationsCompletes / totalVerifications) * 100) : 0,
                    dureeEstimee: ronde.dateFin && ronde.dateDebut ? 
                        Math.round((new Date(ronde.dateFin) - new Date(ronde.dateDebut)) / 60000) : 0 // en minutes
                },
                
                // Métriques de performance du store
                performanceMetrics: this.getPerformanceMetrics()
            };
            
            const endTime = performance.now();
            console.log(`🚀 [RAPPORT EXPORT] Export terminé en ${Math.round(endTime - startTime)}ms`);
            console.log(`📊 [RAPPORT EXPORT] Données exportées:`, {
                etapes: rapportData.configuration.etapes.length,
                verifications: totalVerifications,
                photos: Object.keys(photosParVerif).length,
                tailleDonnees: JSON.stringify(rapportData).length
            });
            
            return rapportData;
            
        } catch (error) {
            console.error('🚀 [RAPPORT EXPORT] Erreur lors de l\'export:', error);
            throw error;
        }
    }

    /**
     * Restaure l'état du store à partir d'un backup exportForRapport (rapportData)
     */
    initializeFromBackup(backup) {
        try {
            if (!backup) throw new Error('Aucune donnée de backup fournie');
            // Format exportForRapport (rapportData)
            if (backup.configuration && backup.configuration.etapes) {
                this.data.excelData.etapes = backup.configuration.etapes || [];
                this.data.excelData.verifications = backup.configuration.verifications || {};
                this.data.excelData.config = backup.configuration.config || {};
            }
            if (backup.images) {
                this.data.images.planGeneral = backup.images.planGeneral || null;
                this.data.images.etapes = new Map(Object.entries(backup.images.etapes || {}));
            }
            if (backup.ronde) {
                this.data.metadata = {
                    typeRondeId: backup.ronde.typeRonde?.id || null,
                    rondeId: backup.ronde.id,
                    typeRonde: backup.ronde.typeRonde || null,
                    site: backup.ronde.site || null,
                    lastUpdate: new Date(),
                    isLoaded: true
                };
            }
            // Vérifications (pour la vue rapport)
            if (backup.verifications) {
                // On ne restaure pas dans le Map interne, mais on peut l'utiliser pour la vue rapport
                this.data.verificationData = new Map();
            }
            // Performance metrics
            if (backup.performanceMetrics) {
                this.performanceMetrics = { ...backup.performanceMetrics };
            }
            console.log('[RONDE STORE] Restauration depuis backup (exportForRapport) réussie', backup);
            return true;
        } catch (error) {
            console.error('[RONDE STORE] Erreur lors de la restauration depuis backup (exportForRapport):', error);
            return false;
        }
    }
}

// Instance singleton
let rondeStoreInstance = null;

function getRondeStore() {
    if (!rondeStoreInstance) {
        rondeStoreInstance = new RondeStore();
    }
    return rondeStoreInstance;
}

// Exposer globalement
if (typeof window !== 'undefined') {
    window.rondeStore = getRondeStore();
    window.getRondeStore = getRondeStore;
}
// Export CommonJS uniquement si disponible (évite ReferenceError: module is not defined en sandbox)
if (typeof module !== 'undefined' && module.exports) {
    module.exports = { RondeStore, getRondeStore };
}