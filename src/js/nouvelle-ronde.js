// Sandbox (contextIsolation): suppression des require. Utiliser window.electron.invoke
const invoke = (channel, ...args) => window.electron && window.electron.invoke
    ? window.electron.invoke(channel, ...args)
    : Promise.reject(new Error('API IPC indisponible'));
// Dépendances Node supprimées (fs/path/XLSX) – tout est géré côté main.

// Variables globales pour la pagination et la recherche
let currentPage = 1;
let itemsPerPage = 6; // Nombre de types de ronde par page
let filteredTypes = []; // Types de ronde filtrés par la recherche
let allTypes = []; // Tous les types de ronde
let startButton, siteInput, selectedType = null;
let searchInput, prevPageBtn, nextPageBtn; // Variables pour la pagination et recherche
let sortOrder = 'desc'; // 'desc' pour décroissant (plus récent en premier), 'asc' pour croissant

// === UTILITAIRE DATES : Gestion fuseau horaire local (CORRECTION TIMEZONE) ===
function getLocalDateTime() {
    const now = new Date();
    // ✅ SOLUTION CORRIGÉE : Utiliser toISOString() et ajuster pour le fuseau local
    // Cela garantit que la date et l'heure sont cohérentes
    const localISO = new Date(now.getTime() - (now.getTimezoneOffset() * 60000)).toISOString();
    return localISO.slice(0, 19); // Format YYYY-MM-DDTHH:MM:SS
}

function updateStartButtonState() {
  if (!startButton || !siteInput) return;
  if (!selectedType) {
    startButton.disabled = true;
    console.warn('[DEBUG] Aucun type sélectionné');
    return;
  }
  console.log('[DEBUG] updateStartButtonState: selectedType=', selectedType);
  const typeOk = !!(selectedType && (selectedType.minio_excel_key || selectedType.filePath || selectedType.excel_path));
  const siteOk = siteInput.value && siteInput.value.trim().length > 0;
  console.log(`[DEBUG] typeOk=${typeOk}, siteOk=${siteOk}`);
  startButton.disabled = !(typeOk && siteOk);
  if (!typeOk) console.warn('[DEBUG] Le type sélectionné ne possède pas de fichier Excel valide (minio_excel_key, filePath ou excel_path manquant)');
  if (!siteOk) console.warn('[DEBUG] Le champ site est vide');
}

// Supprimer synchroniserCompteurAvecBase et genererIdLisibleRondeUnique

// Nouvelle fonction pour créer une ronde :
async function creerNouvelleRonde(typeId, typeRonde, excelData) {
    if (!excelData || !excelData.etapes) {
        throw new Error('Données Excel requises pour démarrer la ronde. Utilisez « Démarrer la ronde » depuis la liste des types.');
    }
    // Vérifier que l'API Electron est disponible
    if (!window.electron || !window.electron.invoke) {
        console.error('[DEBUG] window.electronAPI.generateNextRondeId non disponible');
        console.log('[DEBUG] window.electronAPI:', window.electronAPI);
        throw new Error('API Electron non disponible. Veuillez redémarrer l\'application.');
    }
    
    // Demander l'ID lisible au backend
    const result = await window.electron.invoke('generate-next-ronde-id');
    if (!result || !result.success || !result.idLisible) {
        throw new Error('Impossible de générer un ID lisible unique');
    }
    const idLisible = result.idLisible;
    // Créer la ronde en base et récupérer l'ID numérique
    const user = JSON.parse(localStorage.getItem('user') || '{}');
    const appMode = localStorage.getItem('app_mode') || 'online';
    const siteName = document.getElementById('site-input').value.trim();
    
    // Vérifier que saveRondeData est disponible
    if (!window.electron || !window.electron.invoke) {
        console.error('[DEBUG] window.electronAPI.saveRondeData non disponible');
        throw new Error('API de sauvegarde non disponible. Veuillez redémarrer l\'application.');
    }
    
    // Nettoyer l'objet typeRonde pour ne garder que les propriétés sérialisables
    const cleanTypeRonde = {
        id: typeRonde.id || null,
        nom: typeRonde.nom || '',
        description: typeRonde.description || '',
        excel_path: typeRonde.excel_path || '',
        actif: typeRonde.actif || true,
        created_by: typeRonde.created_by || null,
        date_creation: typeRonde.date_creation || getLocalDateTime()
    };
    
    // S'assurer que toutes les valeurs sont sérialisables
    Object.keys(cleanTypeRonde).forEach(key => {
        if (cleanTypeRonde[key] === undefined) {
            cleanTypeRonde[key] = null;
        }
    });
    
    // En mode offline, user_id peut être null (l'email sera utilisé côté serveur)
    const userId = (appMode === 'offline') ? null : (user && user.id ? user.id : null);
    // En mode offline, passer aussi l'email pour l'identification
    const userEmail = (appMode === 'offline') ? (user && user.email ? user.email : localStorage.getItem('offline_user_email')) : null;
    
    console.log('[DEBUG] Données de ronde à sauvegarder:', {
        idLisible,
        user_id: userId,
        user_email: userEmail,
        mode: appMode,
        type: cleanTypeRonde,
        dateDebut: getLocalDateTime(),
        statut: 'en-cours',
        progression: 0,
        site: siteName
    });
    
    const saveRes = await window.electron.invoke('saveRondeData', {
        idLisible: idLisible,
        user_id: userId,
        user_email: userEmail, // Passer l'email en mode offline
        type: cleanTypeRonde,
        dateDebut: getLocalDateTime(),
        statut: 'en-cours',
        progression: 0,
        site: siteName
    });
    if (!saveRes || !saveRes.id) {
        throw new Error('Impossible de sauvegarder la nouvelle ronde');
    }
    // ✅ STANDARDISATION : Stocker SEULEMENT l'ID lisible (format A-XXXX)
    localStorage.setItem('rondeActuelleId', idLisible);
    // Supprimer rondeActuelleIdLisible pour éviter la confusion
    localStorage.removeItem('rondeActuelleIdLisible');
    // 🚿 Démarrage vierge garanti: purger toute reprise et initialiser l'espace de réponses pour cette ronde
    try {
        localStorage.removeItem('reprise_ronde_data');
        const allVerifsRaw = localStorage.getItem('verifications');
        const allVerifs = allVerifsRaw ? JSON.parse(allVerifsRaw) : {};
        allVerifs[idLisible] = {}; // espace propre pour cette ronde
        localStorage.setItem('verifications', JSON.stringify(allVerifs));
        // Indicateur pour ignorer toute restauration implicite au premier écran de vérification
        localStorage.setItem('start_fresh', 'true');
    } catch(_) {}
            
            // NOUVEAU : Initialiser le store centralisé avec les données pré-parsées
            console.log('[STORE] Initialisation du store centralisé...');
            
            // Vérifier que le store est disponible
            const storeInstance = window.rondeStore;
            if (!storeInstance || typeof storeInstance.initialize !== 'function') {
                const errorMsg = "Le store centralisé n'est pas disponible. Erreur lors du chargement.";
                alert(errorMsg);
                throw new Error(errorMsg);
            }
            
            const success = await storeInstance.initialize({
                typeRondeId: typeId,
        rondeId: idLisible, // ✅ STANDARDISATION : Utiliser l'ID lisible
                typeRonde: typeRonde,
                site: siteName,
                excelData: excelData // Données déjà parsées côté main (passées par loadExcelFromDBAndStartRonde)
            });

            if (!success) {
                throw new Error("Échec de l'initialisation du store centralisé.");
            }

            // Sauvegarde immédiate des étapes pour le rapport (clé rondeActuelleEtapes)
            // Mapping ultra-tolérant pour compatibilité rapport : chaque étape doit avoir numero (Number) et titre (String)
            let etapesCompat = [];
            if (excelData && Array.isArray(excelData.etapes)) {
                etapesCompat = excelData.etapes.map((etape, idx) => {
                    let numero = Number(etape.numero || etape.Numéro || etape['Numéro'] || etape['numero'] || etape['NUMERO'] || idx + 1);
                    let titre = etape.titre || etape.Titre || etape['Titre'] || etape['titre'] || etape['TITRE'] || `Étape ${numero}`;
                    return { numero, titre };
                }).filter(e => e.numero && e.titre);
            }
            if (etapesCompat.length > 0) {
                localStorage.setItem('rondeActuelleEtapes', JSON.stringify(etapesCompat));
                console.log('%c[ULTRA-RAPIDE] Sauvegarde initiale des étapes (compatibles rapport) dans rondeActuelleEtapes', 'color: #16a34a; font-weight: bold;', etapesCompat);
            } else {
                localStorage.removeItem('rondeActuelleEtapes');
                console.warn('[ULTRA-RAPIDE] Aucune étape compatible trouvée à sauvegarder dans rondeActuelleEtapes (nouvelle ronde)');
            }

            // Stocker les informations de base (pour compatibilité)
            const maintenant = new Date();
            const heureDebut = maintenant.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
            const dateDebut = maintenant.toLocaleDateString('fr-FR'); // timeZone supprimé pour utiliser l'heure locale
            
            console.log('[DEBUG] Id du type de ronde sauvegardé dans rondeActuelleTypeId:', typeId);
            console.log('[DEBUG] Heure de début sauvegardée:', heureDebut);
            
            localStorage.setItem('rondeActuelleType', JSON.stringify(typeRonde));
            localStorage.setItem('rondeActuelleSite', siteName);
            localStorage.setItem('rondeActuelleTypeId', typeId.toString());
            localStorage.setItem('rondeActuelleHeureDebut', heureDebut);
            localStorage.setItem('rondeActuelleDateDebut', dateDebut);

            console.log('[STORE] Store centralisé initialisé avec succès');
            console.log('[STORE] Métriques de performance:', storeInstance.getPerformanceMetrics());
            
            // Rediriger vers la première étape
            window.location.href = 'etape.html?etape=0';

}

// Charger le fichier Excel depuis la base de données et démarrer la ronde
async function loadExcelFromDBAndStartRonde(typeId, typeRonde) {
    console.log(`[DB] Chargement du fichier Excel pour le type ${typeId}...`);

    try {
        // Récupérer les données Excel pré-parsées depuis le processus principal
        const result = await invoke('get-parsed-ronde-config', typeId);

        if (!result.success || !result.excelData) {
            throw new Error(result.error || 'Données Excel pré-parsées non trouvées.');
        }
        
        console.log('[DB] Données Excel pré-parsées récupérées:', {
            etapes: result.excelData.etapes.length,
            verifications: Object.keys(result.excelData.verifications).length
        });
        
        await creerNouvelleRonde(typeId, typeRonde, result.excelData);

        } catch (error) {
            console.error('[DB] Erreur lors du chargement:', error);
            showErrorMessage(error.message);
        }
    }


// Fonction d'initialisation principale (async)
async function initializePage() {
    // Initialiser les références aux éléments DOM
    startButton = document.getElementById('start-ronde-btn');
    siteInput = document.getElementById('site-input');
    searchInput = document.getElementById('search-types');
    prevPageBtn = document.getElementById('prev-page');
    nextPageBtn = document.getElementById('next-page');
    
    console.log('[DEBUG] Éléments DOM trouvés:', {
        startButton: !!startButton,
        siteInput: !!siteInput,
        searchInput: !!searchInput,
        prevPageBtn: !!prevPageBtn,
        nextPageBtn: !!nextPageBtn
    });
    
    // Ajouter des styles supplémentaires par programmation
    function addDynamicStyles() {
        const styleEl = document.createElement('style');
        styleEl.textContent = `
            /* Animations */
            @keyframes shake {
                0%, 100% { transform: translateX(0); }
                10%, 30%, 50%, 70%, 90% { transform: translateX(-5px); }
                20%, 40%, 60%, 80% { transform: translateX(5px); }
            }
            
            .shake-animation {
                animation: shake 0.5s cubic-bezier(.36,.07,.19,.97) both;
            }
            
            .error-highlight {
                border-color: #f44336 !important;
                animation: shake 0.5s cubic-bezier(.36,.07,.19,.97) both;
            }
            
            .error-container {
                transition: all 0.3s ease;
            }
            
            /* Styles pour le header des types de ronde avec logo */
            .type-ronde-header {
                display: flex;
                align-items: center;
                gap: 12px;
                margin-bottom: 8px;
            }
            
            .type-ronde-logo {
                flex-shrink: 0;
                display: flex;
                align-items: center;
                justify-content: center;
                width: 40px;
                height: 40px;
                background: #f8f9fa;
                border-radius: 6px;
                border: 1px solid #e9ecef;
            }
            
            .type-ronde-name {
                margin: 0;
                flex: 1;
                font-size: 16px;
                font-weight: 600;
                color: #2563eb;
            }
        `;
        document.head.appendChild(styleEl);
    }
    
    // Améliorer l'interaction du champ site
    function setupSiteInputEnhancements() {
        if (!siteInput) return;

        // Sécurité: forcer l'input à être toujours interactif
        try {
            siteInput.removeAttribute('disabled');
            siteInput.readOnly = false;
            siteInput.style.pointerEvents = 'auto';
            siteInput.style.userSelect = 'text';
            siteInput.tabIndex = 0;
        } catch (error) {
            console.error('[SITE-INPUT] Erreur lors de l\'initialisation:', error);
        }

        // Observer toute tentative future de le désactiver et rétablir immédiatement
        const observer = new MutationObserver(() => {
            if (siteInput.disabled || siteInput.readOnly || getComputedStyle(siteInput).pointerEvents === 'none') {
                console.warn('[SITE INPUT] Réactivation automatique (désactivation détectée)');
                siteInput.disabled = false;
                siteInput.readOnly = false;
                siteInput.style.pointerEvents = 'auto';
            }
        });
        observer.observe(siteInput, { attributes: true, attributeFilter: ['disabled', 'readonly', 'style', 'class'] });

        // Entrée: lancer si un type valide est prêt, sinon éviter tout effet indésirable
        siteInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                if (selectedType && (selectedType.minio_excel_key || selectedType.filePath || selectedType.excel_path)) {
                    startRondeWithSelectedType();
                }
            }
        });

        // Mettre à jour le bouton lorsque le champ est modifié
        siteInput.addEventListener('input', () => {
            // Garde-fou: revalider l'état interactif
            siteInput.disabled = false;
            siteInput.readOnly = false;
            siteInput.style.pointerEvents = 'auto';
            updateStartButtonState();
        });

        // Focus immédiat au premier pointerdown sur toute la zone
        const siteWrapper = siteInput.closest('.input-wrapper') || siteInput.parentElement;
        const focusSite = (e) => {
            e.preventDefault();
            e.stopPropagation();
            siteInput.disabled = false;
            siteInput.readOnly = false;
            siteInput.style.pointerEvents = 'auto';
            siteInput.focus({ preventScroll: true });
            // Positionner le curseur à la fin
            setTimeout(() => {
                if (siteInput.setSelectionRange) {
                    siteInput.setSelectionRange(siteInput.value.length, siteInput.value.length);
                }
            }, 0);
        };
        (siteWrapper || siteInput).addEventListener('pointerdown', focusSite, { capture: true, passive: false });
        
        // Backup: clic simple
        siteInput.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (document.activeElement !== siteInput) {
                siteInput.focus();
            }
        });
    }
    
    // Correction directe des champs de saisie uniquement (jamais les boutons, pour ne pas casser l'état du bouton Démarrer)
    let fixInputsInterval = null;

    function ensureSiteInputEditable() {
        const el = document.getElementById('site-input');
        if (!el) return;
        el.removeAttribute('disabled');
        el.readOnly = false;
        el.style.pointerEvents = 'auto';
        el.style.userSelect = 'text';
        el.setAttribute('tabindex', '0');
    }

    function fixAllInputs() {
        // 1) Toujours réparer en priorité le champ Nom du site (souvent signalé comme bloqué)
        ensureSiteInputEditable();
        // 2) Réparer uniquement input / textarea / select (pas les boutons)
        document.querySelectorAll('input:not([type="button"]):not([type="submit"]), textarea, select').forEach(input => {
            if (input.id === 'site-input') return; // déjà fait
            input.removeAttribute('disabled');
            input.readOnly = false;
            input.style.pointerEvents = 'auto';
            if (input.tagName !== 'SELECT') input.style.userSelect = 'text';
            input.setAttribute('tabindex', input.getAttribute('tabindex') || '0');
        });
    }

    // Correction périodique des champs (toutes les 2 s pour réagir plus vite si blocage)
    fixInputsInterval = setInterval(fixAllInputs, 2000);
    
    // Nettoyer l'intervalle quand on quitte la page
    window.addEventListener('beforeunload', function() {
        if (fixInputsInterval) {
            clearInterval(fixInputsInterval);
        }
    });
    
    // Initialisation
    addDynamicStyles();
    await loadTypesRondeFromDB();
    setupSiteInputEnhancements();
    fixAllInputs(); // Corriger tous les inputs
    updateSortIndicator(); // Mettre à jour l'indicateur de tri
    
    // Mettre le focus automatiquement sur le champ site au chargement
    if (siteInput) {
        // Petit délai pour s'assurer que le DOM est complètement chargé
        setTimeout(() => {
            try {
                siteInput.focus();
                // Si le champ est vide, essayer de charger une valeur par défaut depuis localStorage ou config
                if (!siteInput.value || siteInput.value.trim() === '') {
                    const defaultSite = localStorage.getItem('defaultSite') || '';
                    if (defaultSite) {
                        siteInput.value = defaultSite;
                    }
                }
            } catch (error) {
                console.warn('[SITE-INPUT] Impossible de mettre le focus automatiquement:', error);
            }
        }, 100);
    }
    
    // Configurer le bouton de démarrage
    if (startButton) {
        startButton.addEventListener('click', startRondeWithSelectedType);
        startButton.disabled = true; // Désactivé par défaut jusqu'à ce qu'un type soit sélectionné
    }

    // Event listeners pour la pagination et la recherche
    if (searchInput) {
    searchInput.addEventListener('input', handleSearch);
        console.log('[DEBUG] Event listener ajouté sur searchInput');
    } else {
        console.error('[DEBUG] searchInput non trouvé');
    }
    if (prevPageBtn) {
    prevPageBtn.addEventListener('click', () => changePage(-1));
    }
    if (nextPageBtn) {
    nextPageBtn.addEventListener('click', () => changePage(1));
    }
    
    // Event listener pour le tri
    const sortIndicator = document.querySelector('.sort-indicator');
    if (sortIndicator) {
        sortIndicator.addEventListener('click', toggleSortOrder);
        sortIndicator.style.cursor = 'pointer';
        console.log('[DEBUG] Event listener ajouté sur sortIndicator');
    } else {
        console.error('[DEBUG] sortIndicator non trouvé');
    }
}

// Fonctions manquantes
async function loadTypesRondeFromDB() {
    try {
        console.log('[DEBUG] Début du chargement des types de ronde...');
        
        // Récupérer l'utilisateur connecté et le mode
        const user = JSON.parse(localStorage.getItem('user') || '{}');
        const appMode = localStorage.getItem('app_mode') || 'online';
        const isOffline = appMode === 'offline';
        
        // En mode offline, l'utilisateur n'a pas d'ID (normal)
        if (!isOffline && !user.id) {
            console.error('[DEBUG] Aucun utilisateur connecté');
            showErrorMessage('Vous devez être connecté pour accéder aux types de ronde.');
            return;
        }
        
        // En mode offline, on peut avoir un utilisateur sans ID
        if (isOffline && !user.email && !localStorage.getItem('offline_user_email')) {
            console.error('[DEBUG] Aucun email utilisateur en mode offline');
            showErrorMessage('Email utilisateur requis en mode offline.');
            return;
        }
        
        // Utiliser le nouveau handler qui respecte les permissions utilisateur
        const result = await invoke('get-user-ronde-types', user);
        console.log('[DEBUG] Résultat de get-user-ronde-types:', result);
        
        if (result.success) {
            allTypes = result.types;
            
            // En mode offline, vérifier si des types sont préchargés
            if (isOffline && allTypes.length === 0) {
                // Vérifier si des types sont préchargés dans SQLite
                const preloadCheck = await invoke('check-preloaded-types');
                console.log('[DEBUG] Vérification préchargement:', preloadCheck);
                
                if (preloadCheck.success && preloadCheck.count === 0) {
                    // Aucun type préchargé : l'utilisateur ne s'est jamais connecté en online
                    showOfflineNoTypesMessage('preload');
                    return;
                } else {
                    // Types préchargés mais aucun pour cet utilisateur (normal en offline, tous sont disponibles)
                    // Mais si vraiment aucun, c'est qu'il n'y en a pas du tout
                    showOfflineNoTypesMessage('no-types');
                    return;
                }
            }
            
            // Si aucun type en mode online, c'est qu'il n'y en a pas configuré pour cet utilisateur
            if (!isOffline && allTypes.length === 0) {
                showOfflineNoTypesMessage('no-permissions');
                return;
            }
            
            // Récupérer les logos pour chaque type de ronde
            console.log('[DEBUG] Récupération des logos...');
            for (const type of allTypes) {
                try {
                    const logoResult = await invoke('get-type-ronde-logo', type.id, user);
                    if (logoResult.success) {
                        type.logoPath = `data:${logoResult.mimeType};base64,${logoResult.base64}`;
                        console.log(`✅ [LOGO] Logo trouvé pour type ${type.id}: ${logoResult.mimeType}, ${logoResult.base64.length} chars`);
                    } else {
                        console.log(`ℹ️ [LOGO] Pas de logo pour type ${type.id}: ${logoResult.error}`);
                    }
                } catch (logoError) {
                    console.warn(`Erreur lors de la récupération du logo pour le type ${type.id}:`, logoError);
                }
            }
            
            // Trier selon l'ordre configuré
            sortTypesByDate();
            filteredTypes = [...allTypes];
            console.log('[DEBUG] Types de ronde chargés et triés:', allTypes);
            console.log('[DEBUG] Nombre de types:', allTypes.length);
            console.log('[DEBUG] Appel de displayTypes()...');
            displayTypes();
            console.log('[DEBUG] displayTypes() terminé');
        } else {
            console.error('Erreur lors du chargement des types de ronde:', result.error);
            showErrorMessage('Erreur lors du chargement des types de ronde: ' + result.error);
        }
    } catch (error) {
        console.error('Erreur lors du chargement des types de ronde:', error);
        showErrorMessage('Erreur lors du chargement des types de ronde.');
    }
}

// Fonction pour afficher un message explicatif selon le contexte
function showOfflineNoTypesMessage(reason) {
    const container = document.getElementById('types-ronde-list');
    if (!container) return;
    
    let messageHTML = '';
    
    if (reason === 'preload') {
        // Aucun type préchargé : l'utilisateur ne s'est jamais connecté en online
        messageHTML = `
            <div class="no-types-message offline-message">
                <div class="message-icon">
                    <i class="fas fa-exclamation-triangle"></i>
                </div>
                <h3>⚠️ Aucun type de ronde disponible</h3>
                <p class="message-main">
                    <strong>Vous êtes en mode offline</strong> et aucun type de ronde n'a été préchargé.
                </p>
                <p class="message-detail">
                    Pour utiliser l'application en mode offline, vous devez d'abord vous connecter en <strong>mode online</strong> au moins une fois. 
                    Cela permettra de précharger les types de rondes dans votre base de données locale.
                </p>
                <div class="message-actions">
                    <p class="message-hint">
                        <i class="fas fa-info-circle"></i>
                        <strong>Solution :</strong> Déconnectez-vous et reconnectez-vous en <strong>mode online</strong> pour précharger les types de rondes.
                    </p>
                </div>
            </div>
        `;
    } else if (reason === 'no-types') {
        // Types préchargés mais aucun disponible (peu probable en offline)
        messageHTML = `
            <div class="no-types-message">
                <div class="message-icon">
                    <i class="fas fa-inbox"></i>
                </div>
                <h3>Aucun type de ronde disponible</h3>
                <p class="message-main">
                    Aucun type de ronde n'est actuellement disponible en mode offline.
                </p>
                <p class="message-detail">
                    Veuillez vous connecter en mode online pour vérifier si des types de rondes sont configurés.
                </p>
            </div>
        `;
    } else if (reason === 'no-permissions') {
        // Mode online mais aucun type configuré pour cet utilisateur
        messageHTML = `
            <div class="no-types-message">
                <div class="message-icon">
                    <i class="fas fa-lock"></i>
                </div>
                <h3>Aucun type de ronde configuré</h3>
                <p class="message-main">
                    Aucun type de ronde n'est configuré pour votre compte utilisateur.
                </p>
                <p class="message-detail">
                    Veuillez contacter votre administrateur pour qu'il vous attribue des types de rondes.
                </p>
            </div>
        `;
    }
    
    container.innerHTML = messageHTML;
}

function displayTypes() {
    const container = document.getElementById('types-ronde-list');
    if (!container) {
        console.error('[DEBUG] Conteneur types-ronde-list non trouvé');
        return;
    }

    const startIndex = (currentPage - 1) * itemsPerPage;
    const endIndex = startIndex + itemsPerPage;
    const typesToShow = filteredTypes.slice(startIndex, endIndex);

    console.log('[DEBUG] Affichage des types:', {
        total: filteredTypes.length,
        startIndex,
        endIndex,
        typesToShow: typesToShow.length
    });

    container.innerHTML = '';

    if (typesToShow.length === 0) {
        // Ce cas ne devrait normalement pas arriver car on gère déjà le cas dans loadTypesRondeFromDB
        // Mais on garde un fallback au cas où
        const appMode = localStorage.getItem('app_mode') || 'online';
        if (appMode === 'offline') {
            showOfflineNoTypesMessage('no-types');
        } else {
            container.innerHTML = '<div class="no-results">Aucun type de ronde trouvé</div>';
        }
        return;
    }

    typesToShow.forEach(type => {
        const typeElement = createTypeElement(type);
        container.appendChild(typeElement);
    });

    updatePagination();
}

function createTypeElement(type) {
    const div = document.createElement('div');
    div.className = 'type-ronde-card';
    
    // Formater la date de création
    const dateCreation = type.date_creation ? new Date(type.date_creation) : null;
    const dateFormatted = dateCreation ? dateCreation.toLocaleDateString('fr-FR', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        // timeZone supprimé pour utiliser l'heure locale
    }) : 'Date inconnue';
    
    // Formater l'heure de création
    const heureFormatted = dateCreation ? dateCreation.toLocaleTimeString('fr-FR', {
        hour: '2-digit',
        minute: '2-digit',
        // timeZone supprimé pour utiliser l'heure locale
    }) : '';
    
    div.innerHTML = `
        <div class="type-ronde-header">
            <div class="type-ronde-logo">
                ${type.logoPath ? 
                    `<img src="${type.logoPath}" alt="Logo ${type.nom}" style="max-width:48px;max-height:48px;border-radius:6px;box-shadow:0 2px 4px rgba(0,0,0,0.1);">` : 
                    `<i class="fa fa-clipboard-list"></i>`
                }
            </div>
            <div class="type-ronde-info">
                <h3 class="type-ronde-name">${type.nom}</h3>
                <div class="type-ronde-meta">
                    <span class="type-ronde-date">
                        <i class="fa fa-calendar-alt"></i>
                        ${dateFormatted}${heureFormatted ? ` à ${heureFormatted}` : ''}
                    </span>
                </div>
            </div>
        </div>
        <div class="type-ronde-content">
            <p class="type-ronde-description">${type.description || 'Aucune description disponible'}</p>
        </div>
        <div class="type-ronde-footer">
            <button class="select-type-btn" data-type-id="${type.id}">
                <i class="fa fa-play"></i>
                Sélectionner
            </button>
        </div>
    `;

    const selectBtn = div.querySelector('.select-type-btn');
    selectBtn.addEventListener('click', () => selectType(type));

    return div;
}

async function selectType(type) {
    selectedType = type;
    updateStartButtonState();
    
    // Mettre à jour l'interface pour montrer la sélection
    document.querySelectorAll('.type-ronde-card').forEach(card => {
        card.classList.remove('selected');
    });
    
    const selectedCard = document.querySelector(`[data-type-id="${type.id}"]`).closest('.type-ronde-card');
    if (selectedCard) {
        selectedCard.classList.add('selected');
    }
    
    // Si le champ site est vide, essayer de charger le site_default depuis la configuration Excel
    if (siteInput && (!siteInput.value || siteInput.value.trim() === '')) {
        try {
            const configResult = await window.electron.invoke('get-parsed-ronde-config', type.id);
            if (configResult && configResult.success && configResult.excelData && configResult.excelData.config) {
                const siteDefault = configResult.excelData.config.site_default || configResult.excelData.config['site_default'];
                if (siteDefault && siteDefault.trim() !== '') {
                    siteInput.value = siteDefault.trim();
                    updateStartButtonState();
                    // Mettre le focus sur le champ pour que l'utilisateur puisse modifier si besoin
                    setTimeout(() => {
                        siteInput.focus();
                        siteInput.select();
                    }, 100);
                }
            }
        } catch (error) {
            console.warn('[SITE-INPUT] Impossible de charger le site par défaut:', error);
            // En cas d'erreur, mettre quand même le focus sur le champ
            if (siteInput) {
                setTimeout(() => {
                    siteInput.focus();
                }, 100);
            }
        }
    } else if (siteInput) {
        // Si le champ a déjà une valeur, mettre quand même le focus pour permettre la modification
        setTimeout(() => {
            siteInput.focus();
        }, 100);
    }
}

async function startRondeWithSelectedType() {
    if (!selectedType || !siteInput.value.trim()) {
        showErrorMessage('Veuillez sélectionner un type de ronde et saisir un nom de site.');
        return;
    }

    try {
        await loadExcelFromDBAndStartRonde(selectedType.id, selectedType);
    } catch (error) {
        showErrorMessage(error.message);
    }
}

// Rendre la fonction accessible globalement pour le modal EPI
window.startRondeWithSelectedType = startRondeWithSelectedType;

function handleSearch(event) {
    const searchTerm = event.target.value.toLowerCase();
    filteredTypes = allTypes.filter(type => 
        type.nom.toLowerCase().includes(searchTerm) ||
        (type.description && type.description.toLowerCase().includes(searchTerm))
    );
    // Appliquer le tri sur les résultats filtrés
    filteredTypes.sort((a, b) => {
        const dateA = new Date(a.date_creation || 0);
        const dateB = new Date(b.date_creation || 0);
        if (sortOrder === 'desc') {
            return dateB - dateA;
        } else {
            return dateA - dateB;
        }
    });
    currentPage = 1;
    displayTypes();
}

function changePage(delta) {
    const newPage = currentPage + delta;
    const maxPage = Math.ceil(filteredTypes.length / itemsPerPage);
    
    if (newPage >= 1 && newPage <= maxPage) {
        currentPage = newPage;
        displayTypes();
    }
}

function sortTypesByDate() {
    allTypes.sort((a, b) => {
        const dateA = new Date(a.date_creation || 0);
        const dateB = new Date(b.date_creation || 0);
        if (sortOrder === 'desc') {
            return dateB - dateA; // Ordre décroissant (plus récent en premier)
        } else {
            return dateA - dateB; // Ordre croissant (plus ancien en premier)
        }
    });
}

function toggleSortOrder() {
    sortOrder = sortOrder === 'desc' ? 'asc' : 'desc';
    sortTypesByDate();
    filteredTypes = [...allTypes];
    currentPage = 1; // Retour à la première page
    displayTypes();
    updateSortIndicator();
    console.log('[DEBUG] Ordre de tri changé:', sortOrder);
}

function updateSortIndicator() {
    const sortIndicator = document.querySelector('.sort-indicator');
    if (sortIndicator) {
        const icon = sortIndicator.querySelector('i');
        const text = sortIndicator.querySelector('span');
        
        if (sortOrder === 'desc') {
            icon.className = 'fa fa-sort-amount-down';
            text.textContent = 'Triés par date (plus récent)';
        } else {
            icon.className = 'fa fa-sort-amount-up';
            text.textContent = 'Triés par date (plus ancien)';
        }
    }
}

function updatePagination() {
    const maxPage = Math.ceil(filteredTypes.length / itemsPerPage);
    const prevBtn = document.getElementById('prev-page');
    const nextBtn = document.getElementById('next-page');
    const currentPageSpan = document.getElementById('current-page');
    const totalPagesSpan = document.getElementById('total-pages');
    
    if (prevBtn) prevBtn.disabled = currentPage <= 1;
    if (nextBtn) nextBtn.disabled = currentPage >= maxPage;
    if (currentPageSpan) currentPageSpan.textContent = currentPage;
    if (totalPagesSpan) totalPagesSpan.textContent = maxPage;
    
    console.log('[DEBUG] Pagination mise à jour:', {
        currentPage,
        maxPage,
        totalTypes: filteredTypes.length
    });
}

function showErrorMessage(message) {
    // Créer ou mettre à jour le message d'erreur
    let errorContainer = document.getElementById('error-message');
    if (!errorContainer) {
        errorContainer = document.createElement('div');
        errorContainer.id = 'error-message';
        errorContainer.className = 'error-container';
        document.body.appendChild(errorContainer);
    }
    
    errorContainer.innerHTML = `
        <div class="error-highlight">
            <p>${message}</p>
            <button onclick="this.parentElement.parentElement.remove()">Fermer</button>
        </div>
    `;
    
    // Auto-suppression après 5 secondes
    setTimeout(() => {
        if (errorContainer.parentElement) {
            errorContainer.remove();
        }
    }, 5000);
}

// Appeler l'initialisation quand le DOM est prêt
document.addEventListener('DOMContentLoaded', function() {
    initializePage();
});

// Gestion du modal EPI et du modal nom du site
document.addEventListener('DOMContentLoaded', function() {
  const startBtn = document.getElementById('start-ronde-btn');
  const epiModal = document.getElementById('epiModal');
  const epiConfirmBtn = document.getElementById('epiConfirmBtn');
  const siteModal = document.getElementById('siteModal');
  const siteModalBtn = document.getElementById('siteModalBtn');

  if (startBtn && epiModal && epiConfirmBtn) {
    let epiConfirmed = false;
        // Retirer tous les anciens handlers
    const newStartBtn = startBtn.cloneNode(true);
    startBtn.parentNode.replaceChild(newStartBtn, startBtn);
        startButton = newStartBtn;
        
    newStartBtn.addEventListener('click', function(e) {
      e.preventDefault();
      e.stopImmediatePropagation();
      
      // Obtenir la référence au champ site (au cas où elle ne serait pas encore initialisée)
      const siteInputElement = siteInput || document.getElementById('site-input');
      
      // Vérifier d'abord si le nom du site est rempli
      if (!siteInputElement || !siteInputElement.value || !siteInputElement.value.trim()) {
        // Afficher le modal nom du site
        if (siteModal) {
          siteModal.style.display = 'flex';
          // Mettre automatiquement le focus sur le champ site après l'ouverture du modal
          setTimeout(() => {
            if (siteInputElement) {
              siteInputElement.focus();
              siteInputElement.select();
            }
          }, 100);
        } else {
          // Fallback si le modal n'existe pas
          alert('Veuillez saisir le nom du site avant de commencer la ronde.');
          if (siteInputElement) {
            siteInputElement.focus();
          }
        }
        return false;
      }
      
      // Vérifier ensuite si un type de ronde est sélectionné
      if (!selectedType) {
        if (siteModal) {
          siteModal.style.display = 'flex';
          const message = siteModal.querySelector('.epi-message p');
          if (message) {
            message.textContent = 'Veuillez sélectionner un type de ronde et saisir un nom de site.';
          }
        } else {
          alert('Veuillez sélectionner un type de ronde et saisir un nom de site.');
        }
        return false;
      }
      
      // Si tout est OK et que EPI n'est pas confirmé, afficher le modal EPI
      if (!epiConfirmed) {
        epiModal.style.display = 'flex';
        return false;
      }
      
      // Si EPI est confirmé, lancer directement
      if (typeof window.startRondeWithSelectedType === 'function') {
        window.startRondeWithSelectedType();
      }
    });
        
      // Fermer le modal nom du site
    if (siteModalBtn && siteModal) {
      siteModalBtn.addEventListener('click', function() {
        siteModal.style.display = 'none';
        // Focus sur le champ site après fermeture du modal
        const siteInputElement = siteInput || document.getElementById('site-input');
        if (siteInputElement) {
          setTimeout(() => {
            siteInputElement.focus();
            siteInputElement.select();
          }, 100);
        }
      });
      
      // Fermer aussi en cliquant sur l'overlay
      siteModal.addEventListener('click', function(e) {
        if (e.target === siteModal) {
          siteModal.style.display = 'none';
          const siteInputElement = siteInput || document.getElementById('site-input');
          if (siteInputElement) {
            setTimeout(() => {
              siteInputElement.focus();
              siteInputElement.select();
            }, 100);
          }
        }
      });
    }
        
    epiConfirmBtn.addEventListener('click', function() {
      epiConfirmed = true;
      epiModal.style.display = 'none';
      if (typeof window.startRondeWithSelectedType === 'function') {
        window.startRondeWithSelectedType();
      }
    });
  }
});