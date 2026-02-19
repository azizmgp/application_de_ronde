// Sandbox: plus de require; wrapper IPC sécurisé
const invoke = (ch, ...args) => (window.electron && window.electron.invoke)
    ? window.electron.invoke(ch, ...args)
    : Promise.reject(new Error('API IPC indisponible'));

// === UTILITAIRE DATES : Gestion fuseau horaire local (CORRECTION TIMEZONE) ===
function getLocalDateTime() {
    const now = new Date();
    // ✅ SOLUTION CORRIGÉE : Utiliser toISOString() et ajuster pour le fuseau local
    // Cela garantit que la date et l'heure sont cohérentes
    const localISO = new Date(now.getTime() - (now.getTimezoneOffset() * 60000)).toISOString();
    return localISO.slice(0, 19); // Format YYYY-MM-DDTHH:MM:SS
}

// Variables globales
let etapeNumero = null;
let etapeData = null;
let etapesData = [];
let verificationsParEtape = {};
let rondeConfig = null;
let rondeId = null; // ID de la ronde actuelle pour le calcul de progression

// Variables pour navigation SPA cross-page
let spaFromVerification = false;

// ===== VALIDATION DES PRÉREQUIS D'ÉTAPES =====
// Fonctions de blocage supprimées - toutes les étapes sont maintenant toujours accessibles

// ===== NAVIGATION SPA INTÉGRÉE =====
let spaNavigation = {
    isNavigating: false,
    currentEtape: null,
    
    async navigateToEtape(num, options = {}) {
        if (this.isNavigating && !options.force) {
            return;
        }
        
        try {
            this.isNavigating = true;
            const startTime = performance.now();
            
            console.log(`[SPA NAVIGATION] Navigation vers étape ${num}`);
            
            // Mettre à jour l'URL sans rechargement
            if (!options.fromHistory) {
                window.history.pushState({ etape: num }, '', `?etape=${num}`);
            }
            
            // Mettre à jour les variables globales
            etapeNumero = num;
            this.currentEtape = num;
            
            // Rendu instantané de la vue
            await this.renderEtapeView(num);
            
            const navTime = Math.round(performance.now() - startTime);
            console.log(`[SPA NAVIGATION] Navigation terminée en ${navTime}ms (INSTANTANÉ !)`);
            
            // Afficher l'indicateur de performance
            this.showPerformanceIndicator(navTime);
            
        } catch (error) {
            console.error('[SPA NAVIGATION] Erreur:', error);
            // Fallback vers navigation classique
            window.location.href = `etape.html?etape=${num}`;
        } finally {
            this.isNavigating = false;
        }
    },
    
    async renderEtapeView(num) {
        // 1. Mettre à jour le titre
        this.updateTitle(num);
        
        // 2. Basculer les sections
        this.toggleSections(num);
        
        // 3. Mettre à jour les boutons
        this.updateNavigationButtons(num);
        
        // 4. Charger les images (depuis le store si possible)
        await this.loadImages(num);
        
        // 5. Mettre à jour la sidebar
        this.updateSidebar(num);
    },
    
    updateTitle(num) {
        const titleElement = document.getElementById('etapeTitle');
        const navTitleElement = document.getElementById('navTitle');
        
        let title = num === 0 ? 'Plan général de la ronde' : `Étape ${num}`;
        
        // Chercher un nom personnalisé dans les données
        if (num > 0 && etapesData.length > 0) {
            const etapeData = etapesData.find(e => e.numero === num);
            if (etapeData && etapeData.nom) {
                title = etapeData.nom;
            }
        }
        
        if (titleElement) titleElement.textContent = title;
        if (navTitleElement) navTitleElement.textContent = title;
        document.title = `${title} - Application de Rondes`;
    },
    
    toggleSections(num) {
        const planGeneralSection = document.getElementById('planGeneralSection');
        const etapeNormaleSection = document.getElementById('etapeNormaleSection');
        
        if (num === 0) {
            if (planGeneralSection) planGeneralSection.style.display = 'block';
            if (etapeNormaleSection) etapeNormaleSection.style.display = 'none';
        } else {
            if (planGeneralSection) planGeneralSection.style.display = 'none';
            if (etapeNormaleSection) etapeNormaleSection.style.display = 'block';
        }
    },
    
    updateNavigationButtons(num) {
        const prevBtn = document.getElementById('prevEtapeBtn');
        const nextBtn = document.getElementById('nextEtapeBtn');
        const startBtn = document.getElementById('startEtapesBtn');
        const startVerifBtn = document.getElementById('startVerificationBtn');
        
        // Bouton "Commencer les étapes" (étape 0)
        if (startBtn) {
            if (num === 0) {
                startBtn.style.display = 'block';
                startBtn.onclick = () => this.navigateToEtape(1);
            } else {
                startBtn.style.display = 'none';
            }
        }
        
        // Bouton "Commencer les vérifications" (étapes 1+)
        if (startVerifBtn) {
            if (num > 0) {
                startVerifBtn.style.display = 'block';
                
                // Toutes les étapes sont maintenant toujours accessibles
                    startVerifBtn.disabled = false;
                    startVerifBtn.className = 'action-button';
                    startVerifBtn.style.opacity = '1';
                    startVerifBtn.style.cursor = 'pointer';
                    startVerifBtn.innerHTML = '<i class="fas fa-play"></i> Commencer les vérifications';
                    startVerifBtn.title = '';
                    startVerifBtn.onclick = () => {
                        window.location.href = `verification.html?etape=${num}&verification=0`;
                    };
            } else {
                startVerifBtn.style.display = 'none';
            }
        }
        
        // Boutons précédent/suivant
        if (prevBtn) {
            if (num > 0) {
                prevBtn.style.display = 'block';
                prevBtn.onclick = () => this.navigateToEtape(num - 1);
            } else {
                prevBtn.style.display = 'none';
            }
        }
        
        if (nextBtn) {
            const maxEtape = etapesData.length > 0 ? Math.max(...etapesData.map(e => e.numero)) : 1;
            if (num < maxEtape) {
                nextBtn.style.display = 'block';
                nextBtn.onclick = () => this.navigateToEtape(num + 1);
            } else {
                nextBtn.style.display = 'none';
            }
        }
    },
    
    async loadImages(num) {
        try {
            if (num === 0) {
                await chargerImageEtape('planGeneralImage', 'plan_general', 0);
            } else {
                const results = await Promise.all([
                    chargerImageEtape('planImage', 'plan', num),
                    chargerImageEtape('vue3dImage', 'vue_3d', num)
                ]);
                if (results[0] && results[1]) {
                    appliquerAffichagePlanEquipement(results[0].hasImage, results[1].hasImage);
                }
            }
        } catch (error) {
            console.warn('[SPA NAVIGATION] Erreur chargement images:', error);
        }
    },
    
    updateSidebar(num) {
        updateProgressSidebar();
        afficherEtapesDansLaSidebar();
        updateProgressBar();
        updateGlobalProgressBar();
    },
    
    showPerformanceIndicator(navTime) {
        const indicator = document.getElementById('spaPerformanceIndicator');
        const timeSpan = document.getElementById('spaNavTime');
        
        if (indicator && timeSpan) {
            let message;
            if (navTime < 50) {
                message = `⚡ ${navTime}ms - ULTRA RAPIDE!`;
            } else if (navTime < 100) {
                message = `🚀 ${navTime}ms - Très rapide`;
            } else {
                message = `✅ ${navTime}ms - Rapide`;
            }
            
            timeSpan.textContent = message;
            indicator.classList.add('show');
            
            // Masquer après 2 secondes
            setTimeout(() => {
                if (indicator) {
                    indicator.classList.remove('show');
                }
            }, 2000);
        }
    }
};

// Fonction globale pour navigation SPA
window.navigateToEtape = (num, options) => spaNavigation.navigateToEtape(num, options);

document.addEventListener('DOMContentLoaded', () => {
    console.log('Page étape chargée');
    
    // Récupérer le numéro d'étape depuis l'URL
    const urlParams = new URLSearchParams(window.location.search);
    etapeNumero = parseInt(urlParams.get('etape')) || 0;
    
    // Prioriser l'ID de ronde depuis l'URL (reprise depuis l'historique)
    const rondeIdParam = urlParams.get('rondeId');
    if (rondeIdParam && rondeIdParam !== 'undefined' && rondeIdParam !== 'null') {
        rondeId = rondeIdParam;
        console.log('[REPRISE] rondeId récupéré de l\'URL:', rondeId);
        // Synchroniser dans le localStorage pour les autres modules
                    // ✅ STANDARDISATION : rondeActuelleId stocke déjà le format A-XXXX
            // Pas besoin de rondeActuelleIdLisible séparé
        localStorage.setItem('rondeActuelleId', rondeId);
        
        // Si on vient d'une reprise, récupérer aussi le type de ronde
        if (urlParams.get('reprise') === 'true') {
            try {
                const repriseData = JSON.parse(localStorage.getItem('reprise_ronde_data') || '{}');
                if (repriseData && repriseData.typeId) {
                    localStorage.setItem('rondeActuelleTypeId', repriseData.typeId);
                    // Compat ancien code
                    localStorage.setItem('typeRondeId', repriseData.typeId);
                    try {
                        localStorage.setItem('rondeActuelleType', JSON.stringify({ id: repriseData.typeId, nom: repriseData.typeNom || '', fichier: repriseData.typeFichier || '' }));
                    } catch (e) {}
                }
            } catch (e) {
                console.warn('[REPRISE] Impossible de parser reprise_ronde_data:', e);
            }
        }
    } else {
        // Fallback: ancien comportement
        // ✅ STANDARDISATION : Un seul endroit pour l'ID de ronde
        rondeId = localStorage.getItem('rondeActuelleId') || '';
    }
    console.log('rondeId initialisé:', rondeId);
    
    console.log('Numéro d\'étape demandé:', etapeNumero);
    
    // Gérer le bouton retour du navigateur pour SPA
    window.addEventListener('popstate', (event) => {
        const etape = parseInt(new URLSearchParams(window.location.search).get('etape')) || 0;
        spaNavigation.navigateToEtape(etape, { fromHistory: true });
    });
    
    // NOUVEAU : Gestion navigation SPA cross-page depuis vérifications
    handleSPACrossPageNavigation();
    
    // Initialiser la page
    loadEtapeData();
    
    // Configurer les boutons de navigation
    const prevBtn = document.getElementById('prevEtapeBtn');
    if (prevBtn) prevBtn.addEventListener('click', allerEtapePrecedente);

    const nextBtn = document.getElementById('nextEtapeBtn');
    if (nextBtn) nextBtn.addEventListener('click', allerEtapeSuivante);

    const startEtapesBtn = document.getElementById('startEtapesBtn');
    if (startEtapesBtn) {
        startEtapesBtn.addEventListener('click', () => {
            console.log('[SPA] Navigation instantanée vers étape 1');
            spaNavigation.navigateToEtape(1);
        });
    }

    const startVerificationBtn = document.getElementById('startVerificationBtn');
    if (startVerificationBtn) {
        // Toutes les étapes sont maintenant toujours accessibles
            startVerificationBtn.disabled = false;
            startVerificationBtn.className = 'action-button';
            startVerificationBtn.style.opacity = '1';
            startVerificationBtn.style.cursor = 'pointer';
            startVerificationBtn.innerHTML = '<i class="fas fa-tasks"></i> Commencer les vérifications';
            startVerificationBtn.title = '';
            
            startVerificationBtn.addEventListener('click', () => {
                // OPTIMISATION : Navigation plus rapide avec pre-init du store
                console.log(`[OPTIM ETAPE] Démarrage optimisé vers vérifications étape ${etapeNumero}`);
                
                // Pré-charger le store pour la page de vérification
                try {
                    const rondeStore = window.rondeStore;
                    if (rondeStore && rondeStore.isReady()) {
                        // Store déjà prêt, navigation directe
                        console.log('[OPTIM ETAPE] Store prêt, navigation directe');
                        window.location.href = `verification.html?etape=${etapeNumero}&verification=0`;
                    } else {
                        // Store pas prêt, forcer un pre-loading
                        console.log('[OPTIM ETAPE] Pré-chargement du store avant navigation');
                        animatePageTransition('next');
                        setTimeout(() => {
                            window.location.href = `verification.html?etape=${etapeNumero}&verification=0`;
                        }, 100); // Réduire de 300ms à 100ms
                    }
                } catch (error) {
                    console.error('[OPTIM ETAPE] Erreur, fallback navigation classique:', error);
                    animatePageTransition('next');
                    setTimeout(() => {
                        window.location.href = `verification.html?etape=${etapeNumero}&verification=0`;
                    }, 300);
                }
            });
    }

    // Configurer les boutons de navigation de la barre supérieure
    const backBtn = document.getElementById('backBtn');
    const homeBtn = document.getElementById('homeBtn');
    const navTitle = document.getElementById('navTitle');
    
    console.log('Boutons trouvés:', { backBtn, homeBtn });
    
    if (backBtn) {
        console.log('Configuration du gestionnaire pour le bouton Retour');
        backBtn.addEventListener('click', async (e) => {
            console.log('Clic sur le bouton Retour détecté');
            e.preventDefault();
            
            // Confirmation avant de quitter
            const confirmation = confirm(
                "Êtes-vous sûr de vouloir quitter cette ronde ?\n\n" +
                "✅ Votre progression sera automatiquement sauvegardée\n" +
                "🔄 Vous pourrez reprendre cette ronde depuis la page Historique\n" +
                "📊 Progression actuelle : " + calculateProgression(etapesData, verificationsParEtape) + "%"
            );
            
            if (confirmation) {
                console.log('🔄 [AUTO-SAVE] Sauvegarde avant retour à l\'accueil...');
                
                // NOUVELLE FONCTIONNALITÉ : Sauvegarde automatique avant de quitter
                await sauvegarderRondeEnCours();
                
                animatePageTransition('prev');
                setTimeout(() => {
                    window.location.href = 'page_accueil.html';
                }, 300);
            }
        });
    } else {
        console.error('Bouton Retour non trouvé dans le DOM');
    }
    
    if (homeBtn) {
        console.log('Configuration du gestionnaire pour le bouton Accueil');
        homeBtn.addEventListener('click', async (e) => {
            console.log('Clic sur le bouton Accueil détecté');
            e.preventDefault();
            
            // Confirmation avant de quitter
            const confirmation = confirm(
                "Êtes-vous sûr de vouloir quitter cette ronde ?\n\n" +
                "✅ Votre progression sera automatiquement sauvegardée\n" +
                "🔄 Vous pourrez reprendre cette ronde depuis la page Historique\n" +
                "📊 Progression actuelle : " + calculateProgression(etapesData, verificationsParEtape) + "%"
            );
            
            if (confirmation) {
                console.log('🔄 [AUTO-SAVE] Sauvegarde avant retour à l\'accueil...');
                
                // NOUVELLE FONCTIONNALITÉ : Sauvegarde automatique avant de quitter
                await sauvegarderRondeEnCours();
                
                if (sauvegarderEtatRonde()) {
                    animatePageTransition('prev');
                    setTimeout(() => {
                        window.location.href = 'page_accueil.html';
                    }, 300);
                }
            }
        });
    } else {
        console.error('Bouton Accueil non trouvé dans le DOM');
    }

    // Ajouter une transition douce lors du chargement initial de la page
    const mainContent = document.querySelector('.main-content');
    if (mainContent) {
        mainContent.style.opacity = '0';
        mainContent.style.transform = 'translateY(20px)';
        setTimeout(() => {
            mainContent.style.opacity = '1';
            mainContent.style.transform = 'translateY(0)';
        }, 100);
    }

    // Lightbox image
    document.body.addEventListener('click', function(e) {
        // Cible les images dans .image-wrapper, .simple-image-zone (plan général) ET #vue3dImage (Vue 3D)
        if (e.target && e.target.tagName === 'IMG' && 
            (e.target.closest('.image-wrapper') || 
             e.target.closest('.simple-image-zone') || 
             e.target.closest('#vue3dImage'))) {
            const lightbox = document.getElementById('image-lightbox');
            const lightboxImg = document.getElementById('lightbox-img');
            lightboxImg.src = e.target.src;
            lightbox.classList.add('active');
        }
    });
    // Fermer lightbox sur bouton ou croix
    document.querySelector('.lightbox-close').addEventListener('click', function() {
        document.getElementById('image-lightbox').classList.remove('active');
    });
    document.getElementById('lightbox-close-btn').addEventListener('click', function() {
        document.getElementById('image-lightbox').classList.remove('active');
    });
    // Fermer lightbox si clic sur fond noir
    document.getElementById('image-lightbox').addEventListener('click', function(e) {
        if (e.target === this) {
            this.classList.remove('active');
        }
    });
});

const typeRondeLabel = document.getElementById('typeRondeLabel');
if (typeRondeLabel) {
  let typeRonde = '';
  try {
    const typeObj = JSON.parse(localStorage.getItem('rondeActuelleType'));
    typeRonde = typeObj && typeObj.nom ? typeObj.nom : '';
  } catch (e) {}
  if (!typeRonde) {
    typeRonde = localStorage.getItem('rondeActuelleTypeId') || '';
  }
  // ✅ STANDARDISATION : rondeActuelleId contient maintenant toujours le format A-XXXX
  let rondeId = localStorage.getItem('rondeActuelleId') || '';
  if (rondeId) {
    typeRondeLabel.textContent = typeRonde ? `${typeRonde} #${rondeId}` : `#${rondeId}`;
  } else {
  typeRondeLabel.textContent = typeRonde || '';
  }
}

// Fonction pour réinitialiser le store depuis les données sauvées
async function reinitialiserStoreDepuisLocalStorage(rondeStore) {
    try {
        const typeId = localStorage.getItem('rondeActuelleTypeId');
        const rondeId = localStorage.getItem('rondeActuelleId');
        const typeRonde = localStorage.getItem('rondeActuelleType');
        const site = localStorage.getItem('rondeActuelleSite');
        
        if (!typeId) {
            throw new Error('Aucune ronde active trouvée dans le localStorage');
        }
        
        console.log('[STORE] Réinitialisation avec:', { typeId, rondeId, site });
        
        // Récupérer les données Excel pré-parsées depuis le processus principal
    const result = await invoke('get-parsed-ronde-config', typeId);
        
        if (!result.success || !result.excelData) {
            throw new Error(result.error || 'Données Excel non récupérées');
        }
        
        // Réinitialiser le store
        const success = await rondeStore.initialize({
            typeRondeId: typeId,
            rondeId: rondeId,
            typeRonde: typeRonde ? JSON.parse(typeRonde) : null,
            site: site,
            excelData: result.excelData
        });
        
        if (!success) {
            throw new Error('Échec de la réinitialisation du store');
        }
        
        console.log('[STORE] Store réinitialisé avec succès');
        
    } catch (error) {
        console.error('[STORE] Erreur lors de la réinitialisation:', error);
        throw error;
    }
}

// NOUVELLE LOGIQUE : CHARGEMENT RAPIDE DEPUIS LE STORE CENTRALISÉ
async function loadEtapeData() {
    // 🚀 PRÉCHARGEMENT ULTRA-RAPIDE : Charger toutes les images en arrière-plan
    const typeRondeId = localStorage.getItem('rondeActuelleTypeId');
    if (typeRondeId) {
        const imageCache = getImageCache();
        
        // Récupérer la configuration pour précharger toutes les images
        try {
            const configResult = await invoke('get-parsed-ronde-config', typeRondeId);
            
            if (configResult && configResult.success && configResult.data) {
                // Précharger toutes les images en arrière-plan (non-bloquant)
                imageCache.preloadTypeImages(typeRondeId, configResult.data).catch(error => {
                    console.warn('[PRELOAD] Erreur préchargement (non-critique):', error);
                });
                console.log(`[PRELOAD] 🚀 Préchargement ultra-rapide lancé pour ${configResult.data.etapes?.length || 0} étapes`);
            }
        } catch (error) {
            console.warn('[PRELOAD] Impossible de récupérer la config pour préchargement:', error);
        }
    }
    
    try {
        // NOUVEAU : Utiliser le store centralisé
        const rondeStore = window.rondeStore;
        
        if (!rondeStore) {
            throw new Error("Store centralisé non disponible. Veuillez redémarrer l'application.");
        }
        
        // Si le store n'est pas initialisé, le réinitialiser avec les données du localStorage
        if (!rondeStore.isReady()) {
            console.log('[STORE] Store non initialisé, tentative de récupération des données...');
            
            // Utiliser le debugger pour une réinitialisation robuste si disponible
            if (window.etapeDebugger) {
                console.log('[STORE] Utilisation du debugger pour réinitialisation...');
                await window.etapeDebugger.forcerReinitialisation();
            } else {
                await reinitialiserStoreDepuisLocalStorage(rondeStore);
            }
        }
        
        if (!rondeStore.isReady()) {
            throw new Error("Store centralisé non initialisé. Veuillez redémarrer la ronde.");
        }

        // Récupérer les données depuis le store
        etapesData = rondeStore.getEtapes();
        verificationsParEtape = rondeStore.getVerifs(etapeNumero);

        console.log(`[STORE] ${etapesData.length} étapes chargées depuis le store`);

        // Vérifier que le numéro d'étape est valide
        if (etapeNumero > 0 && !etapesData.some(e => e.numero === etapeNumero)) {
            throw new Error(`L'étape ${etapeNumero} n'existe pas dans la configuration.`);
        }

        // Trouver l'étape correspondante si ce n'est pas le plan général
        if (etapeNumero > 0) {
            etapeData = rondeStore.getEtape(etapeNumero);
            if (!etapeData) {
                throw new Error(`Étape ${etapeNumero} non trouvée.`);
            }
        }
        
        // Initialiser la page avec les données
        initializeEtapePage();
        
    } catch (error) {
        console.error('Erreur lors du chargement des données:', error);
        displayError(error.message);
    }
}

// La fonction initializeEtapePage est légèrement adaptée pour utiliser le store centralisé
function initializeEtapePage() {
    console.log('[DEBUG] Initialisation de la page étape');
    console.log('[DEBUG] Numéro d\'étape:', etapeNumero);
    
    const rondeStore = window.rondeStore;
    
    // Sécurité UX : forcer le passage par l'étape 0
    if (etapeNumero > 0 && localStorage.getItem('vu_etape_0') !== 'true') {
        window.location.href = 'etape.html?etape=0';
        return;
    }
    
    // Gérer l'affichage selon qu'il s'agit du plan général ou d'une étape normale
    if (etapeNumero === 0) {
        localStorage.setItem('vu_etape_0', 'true');
        console.log('[DEBUG] Affichage du plan général');
        document.getElementById('etapeTitle').textContent = 'Plan général de la ronde';
        document.getElementById('planGeneralSection').style.display = 'block';
        document.getElementById('etapeNormaleSection').style.display = 'none';
        
        // NOUVEAU : Récupérer l'image depuis le store
        const planGeneralImage = rondeStore.getPlanGeneralImage();
        const planGeneralImageDiv = document.getElementById('planGeneralImage');

        if (planGeneralImage) {
            const img = document.createElement('img');
            img.src = planGeneralImage;
            img.alt = 'Plan général';
            img.style.maxWidth = '100%';
            img.style.height = 'auto';
            img.style.cursor = 'pointer';
            planGeneralImageDiv.innerHTML = '';
            planGeneralImageDiv.appendChild(img);
            console.log('[STORE] Plan général chargé depuis le store');
        } else {
            // Essayer de charger l'image du plan général via l'API IPC en fallback
            planGeneralImageDiv.innerHTML = '<div class="loading-message"><i class="fas fa-spinner fa-spin"></i> Chargement du plan général...</div>';
            
            
            // Récupérer l'ID du type de ronde
            let typeRondeId = localStorage.getItem('rondeActuelleTypeId');
            if (typeRondeId) {
                typeRondeId = parseInt(typeRondeId, 10);
                }
            if (!typeRondeId || isNaN(typeRondeId)) {
                planGeneralImageDiv.innerHTML = `
                    <div class="no-image-placeholder">
                        <i class="fas fa-exclamation-triangle fa-3x"></i>
                        <p>ID de type de ronde manquant</p>
                        <small>Impossible de charger le plan général</small>
                    </div>`;
                return;
            }
            
            console.log(`[FALLBACK CONFIG DEBUG] Appel get-plan-general-image avec ID: ${typeRondeId}`);
            invoke('get-plan-general-image', typeRondeId).then(result => {
                if (result && result.success && result.base64) {
                    const img = document.createElement('img');
                    img.src = `data:${result.mimeType};base64,${result.base64}`;
                    img.alt = 'Plan général';
                    img.style.maxWidth = '100%';
                    img.style.height = 'auto';
                    planGeneralImageDiv.innerHTML = '';
                    planGeneralImageDiv.appendChild(img);
                    console.log('[FALLBACK CONFIG] Plan général chargé via IPC');
                } else {
                    planGeneralImageDiv.innerHTML = `
                        <div class="no-image-placeholder">
                            <i class="fas fa-map fa-3x"></i>
                            <p>Plan général non configuré</p>
                            <small>Configurez l'image dans Excel</small>
                        </div>`;
                    console.warn('[FALLBACK CONFIG] Plan général non trouvé via IPC:', result.error || 'Pas de configuration');
                }
            }).catch(error => {
                planGeneralImageDiv.innerHTML = `
                    <div class="no-image-placeholder">
                        <i class="fas fa-exclamation-triangle fa-3x"></i>
                        <p>Erreur de chargement du plan général</p>
                        <small>Vous pouvez continuer sans le plan général</small>
                    </div>`;
                console.error('[FALLBACK CONFIG] Erreur lors du chargement du plan général:', error);
            });
        }
    } else {
        // Étape normale
        document.getElementById('etapeTitle').textContent = etapeData.titre;
        document.getElementById('planGeneralSection').style.display = 'none';
        document.getElementById('etapeNormaleSection').style.display = 'block';
        
        // Charger les images de l'étape (plan détaillé et vue 3D), puis adapter l'affichage
        const planPromise = chargerImageEtape('planImage', 'plan_detaille', etapeData.numero);
        const equipPromise = chargerImageEtape('vue3dImage', 'vue_3d', etapeData.numero);
        if (planPromise && equipPromise && typeof planPromise.then === 'function' && typeof equipPromise.then === 'function') {
            Promise.all([planPromise, equipPromise]).then(function(results) {
                appliquerAffichagePlanEquipement(results[0].hasImage, results[1].hasImage);
            });
        } else {
            appliquerAffichagePlanEquipement(true, true);
        }
    }
    
    // Marquer l'étape comme visitée
    localStorage.setItem(`vu_etape_${etapeNumero}`, 'true');
    // Toujours récupérer les statuts à jour depuis le store
    if (window.rondeStore && rondeStore.isReady && rondeStore.isReady()) {
        verificationsParEtape = {};
        etapesData.forEach(etape => {
            verificationsParEtape[etape.numero] = rondeStore.getVerifs(etape.numero);
        });
    }
    // Mettre à jour la barre de progression avec les données à jour
    updateProgressBar();
    // Afficher la sidebar des étapes
    afficherEtapesDansLaSidebar();
}

// Importer le cache d'images ultra-rapide
// Import dynamique sécurisé (service déjà chargé via balise script sinon exposé window.getImageCacheService)
let getImageCache;
try { if (window.imageCacheService && window.imageCacheService.getImageCache) { getImageCache = window.imageCacheService.getImageCache; } } catch(_) {}
if (!getImageCache) {
    getImageCache = function(){ return { preloadTypeImages:()=>Promise.resolve(), getPlanGeneral:()=>Promise.resolve(null), getImage:()=>Promise.resolve(null) }; };
}

/** Affiche uniquement les zones Plan/Equipement qui ont une image ; celle restante prend toute la place. */
function appliquerAffichagePlanEquipement(hasPlan, hasEquipement) {
    const grid = document.getElementById('etapeImageGrid');
    const planCard = document.getElementById('planCard');
    const equipementCard = document.getElementById('equipementCard');
    if (!grid || !planCard || !equipementCard) return;
    grid.classList.remove('single-plan', 'single-equipement');
    if (hasPlan && hasEquipement) {
        planCard.style.display = '';
        equipementCard.style.display = '';
    } else if (hasPlan) {
        planCard.style.display = '';
        equipementCard.style.display = 'none';
        grid.classList.add('single-plan');
    } else if (hasEquipement) {
        planCard.style.display = 'none';
        equipementCard.style.display = '';
        grid.classList.add('single-equipement');
    } else {
        planCard.style.display = '';
        equipementCard.style.display = '';
    }
}

// Fonction pour charger les images d'étape avec cache ultra-rapide
// Retourne une Promise<{ hasImage: boolean }> pour plan_detaille et vue_3d (pour adapter le layout).
function chargerImageEtape(elementId, imageType, etapeNumero) {
    const imageDiv = document.getElementById(elementId);
    if (!imageDiv) {
        console.warn(`[IMG] Élément ${elementId} non trouvé`);
        return Promise.resolve({ hasImage: false });
    }
    
    console.log(`[IMG DEBUG] Chargement demandé: ${elementId}, ${imageType}, étape ${etapeNumero}`);
    
    // Cas particulier : Vue 3D -> afficher une image simple (comme plan détaillé)
    if (imageType === 'vue_3d') {
        imageType = 'view3d';
    }
    
    // Cas particulier : plan général (image configurée dans Excel)
    if (imageType === 'plan_general') {
        imageDiv.innerHTML = '<div class=\"loading-message\"><i class=\"fas fa-spinner fa-spin\"></i> Chargement du plan général...</div>';
        
        // Essayer d'abord depuis le store
        const rondeStore = window.rondeStore;
        if (rondeStore && rondeStore.isReady && rondeStore.isReady()) {
            try {
                const planGeneralImage = rondeStore.getPlanGeneralImage();
                if (planGeneralImage) {
                    const img = document.createElement('img');
                    img.src = planGeneralImage;
                    img.alt = 'Plan général';
                    img.style.maxWidth = '100%';
                    img.style.height = 'auto';
                    imageDiv.innerHTML = '';
                    imageDiv.appendChild(img);
                    console.log(`[STORE] Plan général chargé depuis le store`);
                    return;
                }
            } catch (error) {
                console.warn(`[STORE] Erreur accès plan général:`, error);
            }
        }
        
        // Fallback : essayer de charger depuis la configuration
        
        // Récupérer l'ID du type de ronde
        let typeRondeId = null;
        try {
            const typeRonde = JSON.parse(localStorage.getItem('rondeActuelleType') || '{}');
            if (typeRonde && typeRonde.id && typeof typeRonde.id === 'string') {
                typeRondeId = typeRonde.id;
            }
        } catch (e) {}
        if (!typeRondeId) {
            typeRondeId = localStorage.getItem('typeRondeId');
        }
        
        if (!typeRondeId) {
            imageDiv.innerHTML = `<div class=\"no-image-placeholder\"><i class=\"fas fa-exclamation-triangle fa-2x\"></i><p>ID de type de ronde manquant</p></div>`;
            return;
        }
        
    invoke('get-plan-general-image', typeRondeId)
            .then(result => {
                if (result && result.success && result.base64) {
                    const img = document.createElement('img');
                    img.src = `data:${result.mimeType};base64,${result.base64}`;
                    img.alt = 'Plan général';
                    img.style.maxWidth = '100%';
                    img.style.height = 'auto';
                    imageDiv.innerHTML = '';
                    imageDiv.appendChild(img);
                    console.log(`[CONFIG] Plan général chargé depuis la configuration`);
                } else {
                    imageDiv.innerHTML = `<div class=\"no-image-placeholder\"><i class=\"fas fa-map fa-2x\"></i><p>Plan général non configuré</p><small>Configurez l'image dans Excel</small></div>`;
                    console.warn(`[CONFIG] Plan général non trouvé:`, result.error || 'Pas de configuration');
                }
            })
            .catch(error => {
                imageDiv.innerHTML = `<div class=\"no-image-placeholder\"><i class=\"fas fa-exclamation-triangle fa-2x\"></i><p>Erreur de chargement du plan général</p></div>`;
                console.error(`[CONFIG] Erreur lors du chargement du plan général:`, error);
            });
        return;
    }
    
    let resolveEtapeImg;
    const promiseEtape = new Promise(function(r) { resolveEtapeImg = r; });
    
    const rondeStore = window.rondeStore;
    let etapeImage = null;
    
    // Essayer d'abord depuis le store (si disponible et initialisé)
    if (rondeStore && rondeStore.isReady && rondeStore.isReady()) {
        try {
            etapeImage = rondeStore.getEtapeImage(etapeNumero, imageType === 'plan' ? 'plan' : '3d');
            console.log(`[IMG DEBUG] Store résultat: ${etapeImage ? 'trouvé' : 'non trouvé'}`);
        } catch (error) {
            console.warn(`[IMG DEBUG] Erreur accès store:`, error);
        }
    } else {
        console.log(`[IMG DEBUG] Store non disponible ou non initialisé`);
    }
    
    if (etapeImage) {
        const img = document.createElement('img');
        img.src = etapeImage;
        img.alt = imageType === 'plan' ? 'Plan détaillé' : 'Vue 3D';
        img.style.maxWidth = '100%';
        img.style.height = 'auto';
        imageDiv.innerHTML = '';
        imageDiv.appendChild(img);
        console.log(`[STORE] Image ${imageType} de l'étape ${etapeNumero} chargée depuis le store`);
        resolveEtapeImg({ hasImage: true });
        return promiseEtape;
    } else {
        // 🚀 ULTRA-RAPIDE : Utiliser le cache d'images optimisé
        const typeRondeId = localStorage.getItem('rondeActuelleTypeId');
        if (typeRondeId) {
            imageDiv.innerHTML = '<div class="loading-message"><i class="fas fa-spinner fa-spin"></i> Chargement ultra-rapide...</div>';
            
            // Conversion des types pour le cache
            let cacheImageType = imageType;
            let cacheEtapeNumero = etapeNumero;
            
            // Plan général : cas spécial
            if (imageType === 'plan_general') {
                const imageCache = getImageCache();
                imageCache.getPlanGeneral(typeRondeId).then(imageUrl => {
                    if (imageUrl) {
                        const img = document.createElement('img');
                        img.src = imageUrl;
                        img.alt = 'Plan général';
                        img.style.maxWidth = '100%';
                        img.style.height = 'auto';
                        imageDiv.innerHTML = '';
                        imageDiv.appendChild(img);
                        console.log(`[CACHE] Plan général chargé depuis le cache ultra-rapide`);
                    } else {
                        imageDiv.innerHTML = `<div class="no-image-placeholder"><i class="fas fa-map fa-2x"></i><p>Plan général non configuré</p></div>`;
                    }
                }).catch(error => {
                    imageDiv.innerHTML = `<div class="no-image-placeholder"><i class="fas fa-exclamation-triangle fa-2x"></i><p>Erreur de chargement</p></div>`;
                    console.error(`[CACHE] Erreur plan général:`, error);
                });
                return;
            }
            
            // Conversion des types pour correspondre au cache
            if (imageType === 'plan') {
                cacheImageType = 'plan_detaille';
            } else if (imageType === 'view3d') {
                cacheImageType = 'vue_3d';
            }
            
            console.log(`[CACHE] Chargement ultra-rapide: type=${cacheImageType}, étape=${cacheEtapeNumero}`);
            
            // Utiliser le cache ultra-rapide
            const imageCache = getImageCache();
                         imageCache.getImage(cacheImageType, typeRondeId, cacheEtapeNumero).then(imageUrl => {
                if (imageUrl) {
                    const img = document.createElement('img');
                    img.src = imageUrl;
                    
                    // Définir le texte alt selon le type d'image
                    let altText = 'Image';
                    if (imageType === 'plan_general') altText = 'Plan général';
                    else if (imageType === 'plan') altText = 'Plan détaillé';
                    else if (imageType === 'view3d') altText = 'Vue 3D';
                    
                    img.alt = altText;
                    img.style.maxWidth = '100%';
                    img.style.height = 'auto';
                    imageDiv.innerHTML = '';
                    imageDiv.appendChild(img);
                    console.log(`[CACHE] ⚡ Image ${imageType} de l'étape ${cacheEtapeNumero} chargée ultra-rapidement`);
                } else {
                    // Définir l'icône et le titre selon le type d'image
                    let iconClass = 'fas fa-image';
                    let title = 'Image';
                    
                    if (imageType === 'plan_general') {
                        iconClass = 'fas fa-map';
                        title = 'Plan général';
                    } else if (imageType === 'plan') {
                        iconClass = 'fas fa-map';
                        title = 'Plan détaillé';
                    } else if (imageType === 'view3d') {
                        iconClass = 'fas fa-cube';
                        title = 'Vue 3D';
                    }
                    
                    imageDiv.innerHTML = `
                        <div class="no-image-placeholder">
                            <i class="${iconClass} fa-2x"></i>
                            <p>${title} non configuré</p>
                            <small>Image non disponible pour cette étape</small>
                        </div>`;
                    console.warn(`[CACHE] Image ${imageType} de l'étape ${cacheEtapeNumero} non trouvée dans le cache`);
                }
            }).catch(error => {
                // Définir le titre selon le type d'image
                let title = 'Image';
                if (imageType === 'plan_general') title = 'Plan général';
                else if (imageType === 'plan') title = 'Plan détaillé';
                else if (imageType === 'view3d') title = 'Vue 3D';
                
                imageDiv.innerHTML = `
                    <div class="no-image-placeholder">
                        <i class="fas fa-exclamation-triangle fa-2x"></i>
                        <p>Erreur de chargement</p>
                        <small>Impossible de charger ${title.toLowerCase()}</small>
                    </div>`;
                console.error(`[CACHE] Erreur lors du chargement ultra-rapide de l'image ${imageType} de l'étape ${cacheEtapeNumero}:`, error);
            }).finally(async () => {
                // Fallback si toujours pas d'image et pas d'affichage
                const hasImg = imageDiv.querySelector('img');
                if (!hasImg && window.electron && window.electron.invoke) {
                    try {
                        const directType = imageType === 'plan' ? 'plan_detaille' : (imageType === 'view3d' ? 'vue_3d' : imageType);
                        const res = await window.electron.invoke('get-ronde-image', {
                            typeRondeId: typeRondeId,
                            etapeNumero: etapeNumero,
                            imageType: directType
                        });
                        if (res && res.success && res.base64) {
                            const img = document.createElement('img');
                            img.src = `data:${res.mimeType};base64,${res.base64}`;
                            img.alt = imageType;
                            img.style.maxWidth = '100%';
                            img.style.height = 'auto';
                            imageDiv.innerHTML = '';
                            imageDiv.appendChild(img);
                            console.log(`[FALLBACK] Image ${imageType} de l'étape ${etapeNumero} chargée via fallback direct IPC`);
                        }
                    } catch(e) {
                        // ignore
                    }
                }
                resolveEtapeImg({ hasImage: !!imageDiv.querySelector('img') });
            });
            return promiseEtape;
        } else {
            // Définir l'icône et le titre selon le type d'image
            let iconClass = 'fas fa-image';
            let title = 'Image';
            
            if (imageType === 'plan_general') {
                iconClass = 'fas fa-map';
                title = 'Plan général';
            } else if (imageType === 'plan') {
                iconClass = 'fas fa-map';
                title = 'Plan détaillé';
            } else if (imageType === 'view3d') {
                iconClass = 'fas fa-cube';
                title = 'Vue 3D';
            }
            
            imageDiv.innerHTML = `
                <div class="no-image-placeholder">
                    <i class="${iconClass} fa-2x"></i>
                    <p>${title} non disponible</p>
                    <small>Aucun type de ronde sélectionné</small>
                </div>`;
            console.warn(`[IMG] Image ${imageType} de l'étape ${etapeNumero} non trouvée et pas d'ID de type de ronde`);
            resolveEtapeImg({ hasImage: false });
            return promiseEtape;
        }
    }
}

// Cache local pour les images (optimisation performance)
const imageCache = new Map();
const CACHE_EXPIRY = 5 * 60 * 1000; // 5 minutes

// Réécrite pour charger les images depuis MinIO via le backend avec cache
function loadImage(elementId, imageType) {
    const imageDiv = document.getElementById(elementId);
    if (!imageDiv) return;
    
    console.log(`[IMG] Demande d'affichage pour '${imageType}' (elementId=${elementId})`);
    
    // Vérifier le cache d'abord
    const cacheKey = `${elementId}_${imageType}`;
    const cached = imageCache.get(cacheKey);
    if (cached && (Date.now() - cached.timestamp) < CACHE_EXPIRY) {
        console.log(`[CACHE] Image trouvée dans le cache: ${cacheKey}`);
        imageDiv.innerHTML = `<img src="data:${cached.mimeType};base64,${cached.base64}" alt="${imageType}">`;
        return;
    }
    
    imageDiv.innerHTML = '<div class="loader"></div>'; // Affiche un loader

    // Récupération du type de ronde de différentes sources
    let typeRondeId = null;
    
    // 1. Essayer de récupérer depuis rondeActuelleType
    try {
        const typeRonde = JSON.parse(localStorage.getItem('rondeActuelleType') || '{}');
        if (typeRonde && typeRonde.id && typeof typeRonde.id === 'string') {
            typeRondeId = typeRonde.id;
            console.log(`[IMG] ID du type de ronde trouvé dans rondeActuelleType: ${typeRondeId}`);
        }
    } catch (e) {
        console.warn('[IMG] Erreur lors de la récupération du type de ronde depuis localStorage:', e);
    }
    
    // 2. Si pas trouvé, essayer de récupérer depuis rondeStore
    if (!typeRondeId && window.rondeStore && rondeStore.isReady()) {
        try {
            typeRondeId = rondeStore.data.typeRonde.id;
            console.log(`[IMG] ID du type de ronde trouvé dans rondeStore: ${typeRondeId}`);
        } catch (e) {
            console.warn('[IMG] Erreur lors de la récupération du type de ronde depuis rondeStore:', e);
        }
    }
    
    // 3. Si toujours pas trouvé, essayer d'autres clés localStorage
    if (!typeRondeId) {
        try {
            typeRondeId = localStorage.getItem('typeRondeId');
            console.log(`[IMG] ID du type de ronde trouvé dans localStorage.typeRondeId: ${typeRondeId}`);
        } catch (e) {
            console.warn('[IMG] Erreur lors de la récupération du typeRondeId depuis localStorage:', e);
        }
    }

    // Vérifier que l'ID est valide
    if (!typeRondeId || typeRondeId === 'undefined' || typeRondeId === 'null' || isNaN(Number(typeRondeId.replace('type_', '')))) {
        console.error(`[IMG] ID du type de ronde invalide ou manquant: ${typeRondeId}`);
        imageDiv.innerHTML = `
            <div class="no-image-placeholder">
                <i class="fas fa-exclamation-triangle fa-2x"></i>
                <p>ID de type de ronde invalide</p>
                <small>Impossible de charger l'image</small>
            </div>`;
        return;
    }
    
    console.log(`[IMG] Chargement de l'image avec typeRondeId=${typeRondeId}, etapeNumero=${etapeNumero}, imageType=${imageType}`);
    
    invoke('get-ronde-image', {
        typeRondeId: typeRondeId,
        etapeNumero: etapeNumero,
        imageType: imageType 
    }).then(result => {
        if (result.success && result.base64) {
            // Mettre en cache
            imageCache.set(cacheKey, {
                base64: result.base64,
                mimeType: result.mimeType || 'image/jpeg',
                timestamp: Date.now()
            });
            
            imageDiv.innerHTML = `<img src="data:${result.mimeType || 'image/jpeg'};base64,${result.base64}" alt="${imageType}">`;
            console.log(`[IMG] Image '${imageType}' chargée avec succès et mise en cache.`);
        } else {
            // Définir l'icône et le titre selon le type d'image
            let iconClass = 'fas fa-image';
            let title = 'Image';
            
            if (imageType === 'plan_general') {
                iconClass = 'fas fa-map';
                title = 'Plan général';
            } else if (imageType === 'plan') {
                iconClass = 'fas fa-map';
                title = 'Plan détaillé';
            } else if (imageType === 'view3d') {
                iconClass = 'fas fa-cube';
                title = 'Vue 3D';
            }
            
            imageDiv.innerHTML = `
                <div class="no-image-placeholder">
                    <i class="${iconClass} fa-2x"></i>
                    <p>${title} non configuré</p>
                    <small>Image non disponible pour cette étape</small>
                </div>`;
            console.warn(`[IMG] Image '${imageType}' non trouvée. Raison: ${result.error}`);
        }
    }).catch(error => {
        console.error(`[IMG] Erreur IPC lors du chargement de l'image '${imageType}':`, error);
        imageDiv.innerHTML = `
            <div class="no-image-placeholder">
                <i class="fas fa-exclamation-triangle fa-2x"></i>
                <p>Erreur de chargement</p>
                <small>Impossible de charger l'image</small>
            </div>`;
    });
}

// Met à jour la barre latérale de progression
function updateProgressSidebar() {
    console.log('[SIDEBAR] Mise à jour de la barre de progression');
    const sidebar = document.getElementById('progressSidebar');
    if (!sidebar) {
        console.warn('Sidebar non trouvée, impossible de mettre à jour la progression.');
        return;
    }
    
    sidebar.innerHTML = '';
    
    // Titre de la sidebar
    const title = document.createElement('h3');
    title.textContent = 'Étapes de la ronde';
    sidebar.appendChild(title);
    
    // Liste des étapes
    const ul = document.createElement('ul');
    
    etapesData.forEach(etape => {
        const li = document.createElement('li');
        li.className = 'sidebar-etape';
        
        // Marquer l'étape actuelle
        if (etape.numero === etapeNumero) {
            li.classList.add('active');
        }
        
        // Calculer la progression pour cette étape
        const etapeVerifs = verificationsParEtape[etape.numero];
        let totalQuestions = 0;
        let completedQuestions = 0;

        if (etapeVerifs) {
            // CORRECTION: itérer sur les valeurs de l'objet des vérifications
            Object.values(etapeVerifs).forEach(verificationGroup => {
                if (verificationGroup && Array.isArray(verificationGroup.questionsList)) {
                    totalQuestions += verificationGroup.questionsList.length;
                    // Logique de complétion à implémenter ici, pour l'instant on suppose 0
                }
            });
        }

        const progression = totalQuestions > 0 ? (completedQuestions / totalQuestions) * 100 : 0;

        li.innerHTML = `
            <a href="etape.html?etape=${etape.numero}">
                <div class="etape-info">
                    <span class="etape-numero">Étape ${etape.numero}</span>
                    <span class="etape-titre">${etape.titre}</span>
            </div>
                <div class="etape-progression">
                    <div class="progress-bar-container">
                        <div class="progress-bar" style="width: ${progression}%;"></div>
                    </div>
                    <span class="progress-text">${Math.round(progression)}%</span>
                </div>
            </a>
        `;
        ul.appendChild(li);
    });
    
    sidebar.appendChild(ul);
    console.log('[SIDEBAR] Barre de progression mise à jour.');
}

// Afficher les étapes dans la sidebar
function afficherEtapesDansLaSidebar() {
    const stepsListContainer = document.querySelector('.steps-list');
    if (!stepsListContainer) return;
    
    stepsListContainer.innerHTML = '';
    
    // Ajouter d'abord le plan général (étape 0)
    const etapeGenerale = document.createElement('div');
    etapeGenerale.className = 'step-item completed';
    etapeGenerale.style.cursor = 'pointer';
    etapeGenerale.style.marginBottom = '4px';
    etapeGenerale.innerHTML = `
        <div class="step-status-dot"></div>
        <div class="step-card-header" style="display:flex;align-items:center;justify-content:space-between;width:100%;">
            <div class="step-info" style="display:flex;align-items:center;gap:12px;flex:1;">
            <span class="step-number">0</span>
                <div class="step-title" style="flex:1;">
                    <div style="color:#1e40af;font-weight:600;">Plan général</div>
                    <div style="color:#6b7280;font-size:11px;">Vue d'ensemble</div>
            </div>
            </div>
            <div class="step-meta" style="display:flex;align-items:center;gap:8px;margin-left:auto;">
            </div>
        </div>
    `;
    etapeGenerale.addEventListener('click', () => {
        window.location.href = 'etape.html?etape=0';
    });
    stepsListContainer.appendChild(etapeGenerale);
    
    // Ajouter les autres étapes
    etapesData.forEach(etape => {
        // CORRIGER : Utiliser directement les données Excel pour compter les vraies vérifications
        let etapeVerifs = null;
        let nbVerifs = 0;
        
        if (rondeStore.isReady() && rondeStore.data.excelData && rondeStore.data.excelData.verifications) {
            etapeVerifs = rondeStore.data.excelData.verifications[etape.numero];
            nbVerifs = etapeVerifs ? Object.keys(etapeVerifs).length : 0;
        }
        
        console.log(`[DEBUG SIDEBAR] Étape ${etape.numero}: ${nbVerifs} vérifications trouvées dans Excel`);
        
        // Calculer le nombre de vérifications terminées et skipées
        let nbDone = 0;
        let nbSkipped = 0;
        
        if (nbVerifs > 0) {
            // LIRE LES DONNÉES SAUVEGARDÉES DANS LE LOCALSTORAGE (même logique que verification.js)
            try {
                const allVerifications = JSON.parse(localStorage.getItem('verifications') || '{}');
                const rondeIdLocal = localStorage.getItem('rondeActuelleId');
                const rondeVerifications = allVerifications[rondeIdLocal] || {};
                const etapeVerifications = rondeVerifications[etape.numero] || {};
                
                // Compter les vérifications terminées et sautées
                Object.values(etapeVerifications).forEach(verif => {
                    if (verif.status === 'completed') {
                        nbDone++;
                    } else if (verif.status === 'skipped' || verif.status === 'Skip') {
                        nbSkipped++;
                    }
                });
                
                console.log(`[DEBUG SIDEBAR ÉTAPE] Étape ${etape.numero}: Données localStorage - nbDone=${nbDone}, nbSkipped=${nbSkipped}`);
            } catch (error) {
                console.error(`[DEBUG SIDEBAR ÉTAPE] Erreur lecture localStorage pour étape ${etape.numero}:`, error);
                // Fallback vers les données du store
                if (etapeVerifs) {
                    nbDone = Object.values(etapeVerifs).filter(v => v.status === 'completed').length;
                    nbSkipped = Object.values(etapeVerifs).filter(v => v.status === 'skipped' || v.status === 'Skip').length;
                }
            }
        }
        
        const isCurrent = etape.numero === etapeNumero;
        
        // ✅ LOGIQUE CORRIGÉE : Déterminer si l'étape est terminée
        let isDone = false;
        if (nbVerifs > 0) {
            // Une étape est terminée si toutes ses vérifications sont complétées OU sautées
            isDone = (nbDone + nbSkipped) === nbVerifs;
        } else {
            // ✅ CORRECTION : Si pas de vérifications trouvées, utiliser la progression globale
            // Si la progression est à 100%, toutes les étapes sont terminées
            const progressionGlobale = calculateProgression(etapesData, {});
            isDone = progressionGlobale === 100 || etape.numero < etapeNumero;
        }
        
        const isFuture = etape.numero > etapeNumero;
        
        const etapeCard = document.createElement('div');
        etapeCard.className = 'step-item';
        
        // Déterminer le statut de l'étape (même logique que verification.js)
        let stepStatus = 'future';
        if (isCurrent) {
            stepStatus = 'active';
        } else if (isDone) {
            if (nbSkipped === nbVerifs) {
                stepStatus = 'skipped';
            } else {
                stepStatus = 'completed';
            }
        }
        
        // DEBUG : Afficher les détails pour chaque étape
        console.log(`[DEBUG SIDEBAR ÉTAPE] Étape ${etape.numero}: nbVerifs=${nbVerifs}, nbDone=${nbDone}, nbSkipped=${nbSkipped}, isDone=${isDone}, stepStatus=${stepStatus}`);
        
        etapeCard.classList.add(stepStatus);
        etapeCard.style.marginBottom = '4px';
        
        // Gérer l'accessibilité et les interactions
        if (isCurrent) {
            etapeCard.style.cursor = 'default';
        } else {
            // MODIFICATION: Toujours permettre la navigation vers les pages d'étapes
            // Le blocage se fait uniquement sur le bouton "Commencer les vérifications"
            etapeCard.style.cursor = 'pointer';
            etapeCard.style.opacity = '1';
        }
        etapeCard.innerHTML = `
            <div class="step-status-dot"></div>
            <div class="step-card-header" style="display:flex;align-items:center;justify-content:space-between;width:100%;">
                <div class="step-info" style="display:flex;align-items:center;gap:12px;flex:1;">
                <span class="step-number">${etape.numero}</span>
                    <div class="step-title" style="flex:1;">${etape.titre || 'Étape ' + etape.numero}</div>
                </div>
                <div class="step-meta" style="display:flex;align-items:center;gap:8px;margin-left:auto;">
                    <div class="step-verif-count" style="font-size:11px;color:#666;white-space:nowrap;font-weight:500;">${nbDone + nbSkipped}/${nbVerifs} V.</div>
                </div>
            </div>
        `;
        
        // Gestion des clics - navigation toujours autorisée vers les pages d'étapes
        if (!isCurrent) {
            etapeCard.addEventListener('click', () => {
                window.location.href = `etape.html?etape=${etape.numero}`;
            });
        }
        
        stepsListContainer.appendChild(etapeCard);
    });

    // Étape fixe "Signature de fin de ronde" (toujours en dernière, liée à toute la ronde)
    const lastEtapeNum = etapesData.length > 0 ? etapesData[etapesData.length - 1].numero : 1;
    const signatureCard = document.createElement('div');
    signatureCard.className = 'step-item future';
    signatureCard.style.cursor = 'pointer';
    signatureCard.style.marginBottom = '4px';
    signatureCard.innerHTML = `
        <div class="step-status-dot"></div>
        <div class="step-card-header" style="display:flex;align-items:center;justify-content:space-between;width:100%;">
            <div class="step-info" style="display:flex;align-items:center;gap:12px;flex:1;">
                <span class="step-number" style="font-size:10px;"><i class="fas fa-signature"></i></span>
                <div class="step-title" style="flex:1;">Signature de fin de ronde</div>
            </div>
            <div class="step-meta" style="font-size:11px;color:#6b7280;">—</div>
        </div>
    `;
    signatureCard.addEventListener('click', () => {
        window.location.href = `verification.html?etape=${lastEtapeNum}&verification=0&signature=1`;
    });
    stepsListContainer.appendChild(signatureCard);
    
    // Mettre à jour la barre de progression
    updateProgressBar();
    
    // Mettre à jour la barre de progression globale
    updateGlobalProgressBar();
}

/**
 * Calcule la progression globale de la ronde (en %)
 * UTILISE UNE LOGIQUE CORRIGÉE QUI COMPTE LES VRAIES VÉRIFICATIONS
 */
function calculateProgression(etapesData, verificationsParEtape) {
    console.log('[CALC PROGRESSION] Utilisation de la logique corrigée');
    
    // Récupérer les vérifications depuis localStorage
    const allVerifications = JSON.parse(localStorage.getItem('verifications') || '{}');
    const rondeVerifications = allVerifications[rondeId] || {};
    
    // COMPTER LES VRAIES VÉRIFICATIONS DEPUIS LA STRUCTURE DES DONNÉES
    let totalVerifications = 0;
    let completedVerifications = 0;
    
    // Pour chaque étape, compter ses vérifications réelles
    etapesData.forEach(etape => {
        // Obtenir les vérifications de cette étape depuis le store
        let etapeVerifs = null;
        if (window.rondeStore && rondeStore.isReady() && rondeStore.data.excelData && rondeStore.data.excelData.verifications) {
            etapeVerifs = rondeStore.data.excelData.verifications[etape.numero];
        }
        
        if (etapeVerifs) {
            const nbVerifsEtape = Object.keys(etapeVerifs).length;
            totalVerifications += nbVerifsEtape;
            
            // Compter les vérifications complétées pour cette étape
            const etapeVerifications = rondeVerifications[etape.numero] || {};
            Object.values(etapeVerifications).forEach(verif => {
                if (verif.status === 'completed' || verif.status === 'skipped' || verif.status === 'Skip') {
                    completedVerifications++;
                }
            });
            
            console.log(`[CALC PROGRESSION] Étape ${etape.numero}: ${nbVerifsEtape} vérifications au total`);
        }
    });
    
    // Calculer le pourcentage
    const percentage = totalVerifications > 0 ? Math.round((completedVerifications / totalVerifications) * 100) : 0;
    
    console.log(`[CALC PROGRESSION] Résultat corrigé: ${percentage}% (${completedVerifications}/${totalVerifications})`);
    console.log(`[CALC PROGRESSION] rondeId: ${rondeId}, étapes: ${etapesData.length}`);
    
    return percentage;
}

// Mettre à jour la barre de progression
function updateProgressBar() {
    // Toujours récupérer la version à jour des vérifications depuis le store
    const verificationsParEtapeActuel = {};
    etapesData.forEach(etape => {
        if (window.rondeStore && rondeStore.isReady && rondeStore.isReady()) {
            verificationsParEtapeActuel[etape.numero] = rondeStore.getVerifs(etape.numero);
        }
    });
    
    // Utiliser la fonction centralisée pour calculer la progression
    const etapeProgress = calculateProgression(etapesData, verificationsParEtapeActuel);
    
    // Utiliser également la logique centralisée pour compter les vérifications
    let totalVerifs = 0;
    let completedVerifs = 0;
    etapesData.forEach(etape => {
        const etapeVerifs = verificationsParEtapeActuel[etape.numero] || {};
        const verifications = Object.values(etapeVerifs);
        totalVerifs += verifications.length;
        
        // Utiliser la même logique que dans progression.js
        completedVerifs += verifications.filter(verif => {
            return verif.status === 'completed' || verif.status === 'skipped' || verif.status === 'Skip';
        }).length;
    });

    // Mettre à jour l'affichage avec la progression centralisée
    const progressFill = document.querySelector('.progress-fill');
    const progressPercentage = document.getElementById('progressPercentage');
    const progressText = document.getElementById('progressText');
    
    if (progressFill) progressFill.style.width = `${etapeProgress}%`;
    if (progressPercentage) progressPercentage.textContent = `${etapeProgress}%`;
    if (progressText) progressText.textContent = `${completedVerifs}/${totalVerifs}`;
    
    // Log pour le débogage
    console.log(`[DEBUG PROGRESSION ETAPE] Progression centralisée: ${etapeProgress}% (${completedVerifs}/${totalVerifs} vérifications)`);
}

// Animer la transition entre les étapes
function animatePageTransition(direction) {
    const mainContent = document.querySelector('.main-content');
    if (!mainContent) return;
    
    // Ajout d'une classe pour l'animation de sortie
    mainContent.classList.add('page-transition-out');
    
    // Utilisation des animations CSS définies dans notre fichier d'animations
    setTimeout(() => {
        // La navigation vers la nouvelle page sera gérée par les fonctions appelantes
        // La nouvelle page aura l'animation d'entrée définie dans le CSS
    }, 280);
}

// Fonction pour aller à l'étape précédente
function allerEtapePrecedente() {
    if (etapeNumero > 0) {
        console.log('[SPA] Navigation précédente instantanée');
        spaNavigation.navigateToEtape(etapeNumero - 1);
    }
}

// Fonction pour aller à l'étape suivante
function allerEtapeSuivante() {
    if (etapeNumero === 0 || (etapeNumero > 0 && etapeNumero < etapesData.length)) {
        console.log('[SPA] Navigation suivante instantanée');
        spaNavigation.navigateToEtape(etapeNumero + 1);
    }
}

// Fonction pour afficher une erreur
function displayError(message) {
    console.error('Erreur:', message);
    
    const mainContent = document.querySelector('.main-content .etape-section');
    if (mainContent) {
        mainContent.innerHTML = `<div class="error-message">${message}</div>`;
    }
}

// NOUVELLE FONCTIONNALITÉ : Sauvegarde automatique de la ronde en cours dans la base de données
async function sauvegarderRondeEnCours() {
    try {
        console.log('🔄 [AUTO-SAVE] Sauvegarde automatique de la ronde en cours (page étape)...');
        
        // Récupérer les informations de l'utilisateur connecté
        const user = JSON.parse(localStorage.getItem('user') || '{}');
        const userId = user.id || user.userId;
        
        console.log('👤 [AUTO-SAVE DEBUG] Utilisateur:', user);
        console.log('👤 [AUTO-SAVE DEBUG] User ID:', userId);
        
        if (!userId) {
            console.warn('[AUTO-SAVE] Aucun utilisateur connecté trouvé');
            return;
        }
        
        // Récupérer les informations de la ronde
        const rondeId = localStorage.getItem('rondeActuelleId');
        // ✅ STANDARDISATION : rondeId contient déjà le format A-XXXX
        const rondeIdLisible = rondeId;
        const typeRondeId = localStorage.getItem('rondeActuelleTypeId');
        const typeRondeNom = localStorage.getItem('rondeActuelleTypeNom');
        const site = localStorage.getItem('rondeActuelleSite') || 'Non spécifié';
        const dateDebut = localStorage.getItem('rondeActuelleDateDebut');
        const heureDebut = localStorage.getItem('rondeActuelleHeureDebut');
        
        console.log('🔄 [AUTO-SAVE DEBUG] Données de ronde:');
        console.log('  - rondeId:', rondeId);
        console.log('  - rondeIdLisible:', rondeIdLisible);
        console.log('  - typeRondeId:', typeRondeId);
        console.log('  - dateDebut:', dateDebut);
        console.log('  - heureDebut:', heureDebut);
        console.log('  - etapeNumero:', etapeNumero);
        
        // Calculer la progression
        const progression = calculateProgression(etapesData, verificationsParEtape);
        console.log('📊 [AUTO-SAVE DEBUG] Progression calculée:', progression + '%');
        
        // Récupérer toutes les vérifications de la ronde
        const allVerifications = JSON.parse(localStorage.getItem('verifications') || '{}');
        const rondeVerifications = allVerifications[rondeId] || {};
        
        console.log('✅ [AUTO-SAVE DEBUG] Vérifications trouvées:', Object.keys(rondeVerifications));
        
        // Préparer les données de la ronde
        const rondeData = {
            id_lisible: rondeIdLisible,
            user_id: userId,
            type_id: typeRondeId,
            date_debut: dateDebut ? (() => {
                try {
                    // Essayer de parser la date française (dd/mm/yyyy)
                    if (dateDebut.includes('/')) {
                        // Pour les dates françaises, on garde la logique mais on force l'heure locale
                        const [day, month, year] = dateDebut.split('/');
                        const parsedDate = new Date(year, month - 1, day);
                        // Créer une chaîne au format local français
                        return parsedDate.toLocaleDateString('en-CA') + 'T' + // timeZone supprimé pour utiliser l'heure locale 
                               new Date().toLocaleTimeString('en-GB', { 
                                   hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit',
                                   // timeZone supprimé pour utiliser l'heure locale 
                               });
                    }
                    // Sinon, utiliser l'heure locale actuelle
                    return getLocalDateTime();
                } catch (error) {
                    console.warn('[AUTO-SAVE] Erreur parsing date_debut, utilisation de la date actuelle:', error);
                    return getLocalDateTime();
                }
            })() : getLocalDateTime(),
            date_fin: null, // null car la ronde est en cours
            statut: 'en_cours',
            commentaire: `Progression: ${progression}% - Étape ${etapeNumero}`,
            progression: progression,
            heure_debut: heureDebut,
            heure_fin: null,
            derniere_etape: etapeNumero,
            derniere_verification: 0, // 0 car on est sur la page étape
            verifications_data: JSON.stringify(rondeVerifications)
        };
        
        console.log('📊 [AUTO-SAVE] Données de la ronde à sauvegarder:', rondeData);
        
        // Sauvegarder dans la base de données via IPC
        console.log('🔌 [AUTO-SAVE DEBUG] IPC disponible:', typeof window.electron !== 'undefined');
        console.log('🔌 [AUTO-SAVE DEBUG] window.electron.invoke disponible:', typeof window.electron?.invoke === 'function');
        
        if (window.electron && window.electron.invoke) {
            console.log('🔌 [AUTO-SAVE] Appel IPC...');
            const result = await window.electron.invoke('sauvegarder-ronde-en-cours', rondeData);
            
            console.log('📋 [AUTO-SAVE DEBUG] Résultat IPC:', result);
            
            if (result && result.success) {
                console.log('✅ [AUTO-SAVE] Ronde sauvegardée avec succès dans la base de données');
            } else {
                console.error('❌ [AUTO-SAVE] Erreur lors de la sauvegarde:', result?.error);
            }
        } else {
            console.warn('[AUTO-SAVE] IPC non disponible, sauvegarde locale uniquement');
        }
        
    } catch (error) {
        console.error('❌ [AUTO-SAVE] Erreur lors de la sauvegarde automatique:', error);
        console.error('❌ [AUTO-SAVE] Stack trace:', error.stack);
    }
}

function sauvegarderEtatRonde() {
    // Affiche une alerte de confirmation avant de quitter l'étape
    return window.confirm("Vous êtes sur le point de quitter la ronde en cours. Elle sera sauvegardée et vous pourrez la reprendre dans son état de progression actuel depuis la page historique.\n\nVoulez-vous vraiment quitter ?");
}

// Fonction pour sécuriser la récupération des images pour les étapes
function securiserRecuperationImagesEtapes(workbook) {
    const etapesSheet = workbook.Sheets['Etapes'];
    const etapes = XLSX.utils.sheet_to_json(etapesSheet, { header: ["numero", "titre", "image_plan", "image_equipement"], defval: "" });
    etapes.forEach(etape => {
        etape.image_plan = etape.image_plan.trim() || "Aucune image configurée";
        etape.image_equipement = (etape.image_equipement || etape.image_3d || '').trim() || "Aucune image configurée";
    });

    console.log('Étapes chargées:', etapes);
}

// ===== GESTION NAVIGATION SPA CROSS-PAGE =====
function handleSPACrossPageNavigation() {
    try {
        const urlParams = new URLSearchParams(window.location.search);
        const spaFromParam = urlParams.get('spa_from');
        const verifParam = urlParams.get('verif');
        
        if (spaFromParam === 'verification') {
            spaFromVerification = true;
            console.log('🔄 [SPA CROSS] Navigation reçue depuis verification.html');
            
            // Récupérer données de continuité
            const crossPageData = sessionStorage.getItem('spaNavigationData');
            if (crossPageData) {
                try {
                    const data = JSON.parse(crossPageData);
                    console.log('🔄 [SPA CROSS] Données de continuité récupérées:', data);
                    
                    // Afficher bouton de retour vers vérification
                    setTimeout(() => {
                        addReturnToVerificationButton(data.etapeNumero, data.verifNumero);
                    }, 500);
                    
                    // Animation d'entrée ultra-rapide
                    addSPACrossPageAnimation();
                    
                } catch (error) {
                    console.warn('🔄 [SPA CROSS] Erreur parsing données:', error);
                }
            }
            
            // Nettoyer l'URL
            const cleanUrl = new URL(window.location);
            cleanUrl.searchParams.delete('spa_from');
            cleanUrl.searchParams.delete('verif');
            window.history.replaceState({}, '', cleanUrl);
        }
    } catch (error) {
        console.warn('🔄 [SPA CROSS] Erreur gestion navigation:', error);
    }
}

function addReturnToVerificationButton(etapeNum, verifNum) {
    // Vérifier si le bouton existe déjà
    if (document.getElementById('returnToVerificationBtn')) {
        return;
    }
    
    const container = document.querySelector('.etape-actions') || document.querySelector('.button-container') || document.querySelector('.main-content');
    if (!container) return;
    
    const button = document.createElement('button');
    button.id = 'returnToVerificationBtn';
    button.className = 'btn btn-outline spa-cross-btn';
    button.innerHTML = `
        <i class="fas fa-check-circle"></i>
        Retourner à la vérification ${verifNum + 1}
    `;
    
    button.onclick = async () => {
        console.log('🔄 [SPA CROSS] Retour vers verification demandé');
        await navigateBackToVerification(etapeNum, verifNum);
    };
    
    // Ajouter le bouton avec style
    button.style.cssText = `
        background: linear-gradient(135deg, #ff6b6b, #feca57);
        color: white;
        border: none;
        padding: 12px 20px;
        border-radius: 8px;
        margin: 10px 5px;
        font-weight: 600;
        box-shadow: 0 4px 12px rgba(255, 107, 107, 0.3);
        transition: all 0.3s ease;
        animation: spaButtonEntrance 0.5s ease-out;
    `;
    
    container.appendChild(button);
    
    // Suppression automatique après 10 secondes
    setTimeout(() => {
        if (button && button.parentNode) {
            button.style.animation = 'spaButtonExit 0.3s ease-in forwards';
            setTimeout(() => {
                if (button && button.parentNode) {
                    button.parentNode.removeChild(button);
                }
            }, 300);
        }
    }, 10000);
}

async function navigateBackToVerification(etapeNum, verifNum) {
    try {
        console.log(`🔄 [SPA CROSS] Navigation retour vers verification.html?etape=${etapeNum}&verification=${verifNum}`);
        
        // Animation de sortie
        const mainContent = document.querySelector('.main-content') || document.body;
        if (mainContent) {
            mainContent.style.transition = 'opacity 0.15s ease-out, transform 0.15s ease-out';
            mainContent.style.opacity = '0.3';
            mainContent.style.transform = 'translateX(30px)';
        }
        
        // Petit délai puis navigation
        await new Promise(resolve => setTimeout(resolve, 150));
        window.location.href = `verification.html?etape=${etapeNum}&verification=${verifNum}&spa_from=etape`;
        
    } catch (error) {
        console.error('🔄 [SPA CROSS] Erreur navigation retour:', error);
        window.location.href = `verification.html?etape=${etapeNum}&verification=${verifNum}`;
    }
}

function addSPACrossPageAnimation() {
    const mainContent = document.querySelector('.main-content') || document.body;
    if (mainContent) {
        // Animation d'entrée depuis verification
        mainContent.style.opacity = '0.3';
        mainContent.style.transform = 'translateX(30px)';
        mainContent.style.transition = 'opacity 0.3s ease-out, transform 0.3s ease-out';
        
        setTimeout(() => {
            mainContent.style.opacity = '1';
            mainContent.style.transform = 'translateX(0)';
        }, 50);
        
        // Reset après animation
        setTimeout(() => {
            mainContent.style.transition = '';
        }, 350);
    }
}


// Fonction pour ouvrir le lightbox des images Vue 3D
window.openVue3DLightbox = function(imageSrc, imageTitle) {
    console.log(`[LIGHTBOX VUE3D] Ouverture lightbox pour: ${imageTitle}`);
    const lightbox = document.getElementById('image-lightbox');
    const lightboxImg = document.getElementById('lightbox-img');
    
    if (lightbox && lightboxImg) {
        lightboxImg.src = imageSrc;
        lightboxImg.alt = imageTitle;
        lightbox.classList.add('active');
    } else {
        console.error('[LIGHTBOX VUE3D] Éléments lightbox non trouvés');
    }
};

// Fonction pour mettre à jour la barre de progression globale
function updateGlobalProgressBar() {
    try {
        console.log('[PROGRESS BAR] Mise à jour de la barre de progression globale avec logique corrigée...');
        
        // UTILISER LA MÊME LOGIQUE CORRIGÉE QUE calculateProgression
        // Récupérer les vérifications depuis localStorage
        const allVerifications = JSON.parse(localStorage.getItem('verifications') || '{}');
        const rondeVerifications = allVerifications[rondeId] || {};
        
        // COMPTER LES VRAIES VÉRIFICATIONS DEPUIS LA STRUCTURE DES DONNÉES
        let totalVerifications = 0;
        let completedVerifications = 0;
        
        // Pour chaque étape, compter ses vérifications réelles
        etapesData.forEach(etape => {
            // Obtenir les vérifications de cette étape depuis le store
            let etapeVerifs = null;
            if (window.rondeStore && rondeStore.isReady() && rondeStore.data.excelData && rondeStore.data.excelData.verifications) {
                etapeVerifs = rondeStore.data.excelData.verifications[etape.numero];
            }
            
            if (etapeVerifs) {
                const nbVerifsEtape = Object.keys(etapeVerifs).length;
                totalVerifications += nbVerifsEtape;
                
                // Compter les vérifications complétées pour cette étape
                const etapeVerifications = rondeVerifications[etape.numero] || {};
                Object.values(etapeVerifications).forEach(verif => {
                    if (verif.status === 'completed' || verif.status === 'skipped' || verif.status === 'Skip') {
                        completedVerifications++;
                    }
                });
            }
        });
        
        // Calculer le pourcentage
        const percentage = totalVerifications > 0 ? Math.round((completedVerifications / totalVerifications) * 100) : 0;
        
        // Mettre à jour les éléments de la barre de progression
        const progressPercentage = document.getElementById('progressPercentage');
        const progressFill = document.getElementById('progressFill');
        const progressText = document.getElementById('progressText');
        
        if (progressPercentage) {
            progressPercentage.textContent = `${percentage}%`;
        }
        
        if (progressFill) {
            progressFill.style.width = `${percentage}%`;
        }
        
        if (progressText) {
            progressText.textContent = `${completedVerifications}/${totalVerifications}`;
        }
        
        console.log(`[PROGRESS BAR] Progression corrigée: ${percentage}% (${completedVerifications}/${totalVerifications} vérifications)`);
        console.log(`[PROGRESS BAR] Données localStorage:`, rondeVerifications);
        console.log(`[PROGRESS BAR] Nombre d'étapes: ${etapesData.length}`);
        
    } catch (error) {
        console.error('[PROGRESS BAR] Erreur lors de la mise à jour:', error);
    }
}