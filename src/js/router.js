/**
 * Router SPA pour Navigation Ultra-Rapide
 * Remplace tous les window.location.href par une navigation interne
 */

class SPARouter {
    constructor() {
        this.currentEtape = null;
        this.isNavigating = false;
        this.etapesData = [];
        this.verificationsData = {};
        
        console.log('[SPA ROUTER] Initialisation du routeur SPA');
        this.initializeRouter();
    }
    
    /**
     * Initialisation du routeur
     */
    initializeRouter() {
        // Gérer le bouton retour du navigateur
        window.addEventListener('popstate', (event) => {
            const etape = this.getCurrentEtapeFromURL();
            console.log('[SPA ROUTER] Navigation arrière détectée, étape:', etape);
            this.navigateToEtape(etape, { fromHistory: true });
        });
        
        // Navigation initiale
        const initialEtape = this.getCurrentEtapeFromURL();
        if (initialEtape !== null) {
            this.navigateToEtape(initialEtape, { initial: true });
        }
    }
    
    /**
     * Extraire le numéro d'étape depuis l'URL
     */
    getCurrentEtapeFromURL() {
        const urlParams = new URLSearchParams(window.location.search);
        const etape = urlParams.get('etape');
        return etape !== null ? parseInt(etape) : 0;
    }
    
    /**
     * Navigation SPA vers une étape (FONCTION PRINCIPALE)
     * @param {number} num - Numéro de l'étape
     * @param {Object} options - Options de navigation
     */
    async navigateToEtape(num, options = {}) {
        if (this.isNavigating && !options.force) {
            console.log('[SPA ROUTER] Navigation en cours, ignorer');
            return;
        }
        
        try {
            this.isNavigating = true;
            const startTime = performance.now();
            
            console.log(`[SPA ROUTER] Navigation SPA vers étape ${num}`);
            
            // Valider le numéro d'étape
            if (!this.isValidEtape(num)) {
                console.warn(`[SPA ROUTER] Étape invalide: ${num}, fallback vers étape 0`);
                num = 0;
            }
            
            // Mettre à jour l'URL sans rechargement
            if (!options.fromHistory) {
                const newUrl = `${window.location.pathname}?etape=${num}`;
                window.history.pushState({ etape: num }, '', newUrl);
            }
            
            // Rendu de la vue (CŒUR DU SPA)
            await this.renderEtapeView(num);
            
            // Mise à jour de la sidebar
            this.updateSidebar(num);
            
            // Mettre à jour l'état
            this.currentEtape = num;
            
            const navTime = Math.round(performance.now() - startTime);
            console.log(`[SPA ROUTER] Navigation SPA terminée en ${navTime}ms (instantané !)`);
            
        } catch (error) {
            console.error('[SPA ROUTER] Erreur navigation SPA:', error);
            // Fallback vers navigation classique
            window.location.href = `etape.html?etape=${num}`;
        } finally {
            this.isNavigating = false;
        }
    }
    
    /**
     * Validation du numéro d'étape
     */
    isValidEtape(num) {
        if (num === 0) return true; // Plan général
        
        // Vérifier dans les données d'étapes si disponibles
        if (this.etapesData.length > 0) {
            return this.etapesData.some(etape => etape.numero === num);
        }
        
        // Fallback : accepter les numéros raisonnables
        return num >= 0 && num <= 10;
    }
    
    /**
     * Rendu de la vue d'étape (SANS RECHARGEMENT)
     */
    async renderEtapeView(num) {
        console.log(`[SPA ROUTER] Rendu de l'étape ${num}...`);
        
        // 1. Mettre à jour le titre
        this.updateTitle(num);
        
        // 2. Afficher/masquer les sections appropriées
        this.toggleSections(num);
        
        // 3. Charger les images (depuis le store si possible)
        await this.loadImages(num);
        
        // 4. Mettre à jour les boutons de navigation
        this.updateNavigationButtons(num);
        
        // 5. Mettre à jour les indicateurs de progression
        this.updateProgressIndicators(num);
        
        console.log(`[SPA ROUTER] Rendu de l'étape ${num} terminé`);
    }
    
    /**
     * Mise à jour du titre
     */
    updateTitle(num) {
        const titleElement = document.getElementById('etapeTitle');
        const navTitleElement = document.getElementById('navTitle');
        
        let title = '';
        if (num === 0) {
            title = 'Plan général de la ronde';
        } else {
            // Chercher dans les données d'étapes
            const etapeData = this.etapesData.find(e => e.numero === num);
            title = etapeData ? etapeData.nom : `Étape ${num}`;
        }
        
        if (titleElement) {
            titleElement.textContent = title;
        }
        
        if (navTitleElement) {
            navTitleElement.textContent = title;
        }
        
        // Mettre à jour le titre de la page
        document.title = `${title} - Application de Rondes`;
    }
    
    /**
     * Basculer entre les sections (plan général vs étape normale)
     */
    toggleSections(num) {
        const planGeneralSection = document.getElementById('planGeneralSection');
        const etapeNormaleSection = document.getElementById('etapeNormaleSection');
        
        if (num === 0) {
            // Afficher plan général
            if (planGeneralSection) planGeneralSection.style.display = 'block';
            if (etapeNormaleSection) etapeNormaleSection.style.display = 'none';
        } else {
            // Afficher étape normale
            if (planGeneralSection) planGeneralSection.style.display = 'none';
            if (etapeNormaleSection) etapeNormaleSection.style.display = 'block';
        }
    }
    
    /**
     * Chargement optimisé des images
     */
    async loadImages(num) {
        try {
            if (num === 0) {
                // Plan général
                await this.loadImage('planGeneralImage', 'plan_general');
            } else {
                // Images d'étape
                await Promise.all([
                    this.loadImage('planImage', `plan_etape_${num}`),
                    this.loadImage('view3dImage', `view3d_etape_${num}`)
                ]);
            }
        } catch (error) {
            console.warn('[SPA ROUTER] Erreur chargement images:', error);
        }
    }
    
    /**
     * Chargement d'une image spécifique
     */
    async loadImage(containerId, imageKey) {
        const container = document.getElementById(containerId);
        if (!container) return;
        
        try {
            // Utiliser le rondeStore si disponible
            if (window.rondeStore && window.rondeStore.getImage) {
                const imageUrl = await window.rondeStore.getImage(imageKey);
                
                if (imageUrl) {
                    container.innerHTML = `<img src="${imageUrl}" alt="${imageKey}" class="etape-image">`;
                } else {
                    this.showImagePlaceholder(container, imageKey);
                }
            } else {
                this.showImagePlaceholder(container, imageKey);
            }
        } catch (error) {
            console.warn(`[SPA ROUTER] Erreur chargement image ${imageKey}:`, error);
            this.showImagePlaceholder(container, imageKey);
        }
    }
    
    /**
     * Affichage d'un placeholder d'image
     */
    showImagePlaceholder(container, imageKey) {
        const iconClass = imageKey.includes('3d') ? 'fa-cube' : 'fa-map';
        container.innerHTML = `
            <div class="no-image-placeholder">
                <i class="fas ${iconClass} fa-3x"></i>
                <p>Image non disponible</p>
                <small>${imageKey}</small>
            </div>
        `;
    }
    
    /**
     * Mise à jour des boutons de navigation
     */
    updateNavigationButtons(num) {
        const prevBtn = document.getElementById('prevEtapeBtn');
        const nextBtn = document.getElementById('nextEtapeBtn');
        const startBtn = document.getElementById('startEtapesBtn');
        const startVerifBtn = document.getElementById('startVerificationBtn');
        
        // Gérer le bouton "Commencer les étapes" (étape 0)
        if (startBtn) {
            if (num === 0) {
                startBtn.style.display = 'block';
                startBtn.onclick = () => this.navigateToEtape(1);
            } else {
                startBtn.style.display = 'none';
            }
        }
        
        // Gérer le bouton "Commencer la vérification" (étapes 1+)
        if (startVerifBtn) {
            if (num > 0) {
                startVerifBtn.style.display = 'block';
                startVerifBtn.onclick = () => {
                    // Navigation vers les vérifications (sortie du SPA)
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
                prevBtn.disabled = false;
                prevBtn.onclick = () => this.navigateToEtape(num - 1);
            } else {
                prevBtn.style.display = 'none';
            }
        }
        
        if (nextBtn) {
            const maxEtape = this.etapesData.length > 0 ? 
                Math.max(...this.etapesData.map(e => e.numero)) : 1;
            
            if (num < maxEtape) {
                nextBtn.style.display = 'block';
                nextBtn.disabled = false;
                nextBtn.onclick = () => this.navigateToEtape(num + 1);
            } else {
                nextBtn.style.display = 'none';
            }
        }
    }
    
    /**
     * Mise à jour de la sidebar
     */
    updateSidebar(num) {
        // Mettre à jour la progression visuelle
        const progressFill = document.querySelector('.progress-fill');
        if (progressFill && this.etapesData.length > 0) {
            const totalEtapes = this.etapesData.length;
            const progression = num === 0 ? 0 : (num / totalEtapes) * 100;
            progressFill.style.width = `${progression}%`;
        }
        
        // Mettre à jour les éléments de la liste des étapes
        const stepsList = document.querySelector('.steps-list');
        if (stepsList) {
            const steps = stepsList.querySelectorAll('.step-item');
            steps.forEach((step, index) => {
                const stepNumber = index; // 0 = plan général, 1+ = étapes
                
                step.classList.remove('active', 'completed');
                
                if (stepNumber === num) {
                    step.classList.add('active');
                } else if (stepNumber < num) {
                    step.classList.add('completed');
                }
                
                // Ajouter la navigation SPA aux clics
                step.onclick = (e) => {
                    e.preventDefault();
                    this.navigateToEtape(stepNumber);
                };
            });
        }
    }
    
    /**
     * Mise à jour des indicateurs de progression
     */
    updateProgressIndicators(num) {
        const progressPercentage = document.getElementById('progressPercentage');
        if (progressPercentage && this.etapesData.length > 0) {
            const totalEtapes = this.etapesData.length + 1; // +1 pour le plan général
            const progression = Math.round((num / totalEtapes) * 100);
            progressPercentage.textContent = `${progression}%`;
        }
    }
    
    /**
     * Initialiser les données (appelé depuis etape.js)
     */
    setData(etapesData, verificationsData) {
        this.etapesData = etapesData || [];
        this.verificationsData = verificationsData || {};
        
        console.log('[SPA ROUTER] Données initialisées:', {
            etapes: this.etapesData.length,
            verifications: Object.keys(this.verificationsData).length
        });
    }
    
    /**
     * Navigation vers une vérification (sortie du SPA)
     */
    navigateToVerification(etape, verification = 0) {
        console.log(`[SPA ROUTER] Navigation vers vérification ${etape}/${verification} (sortie SPA)`);
        window.location.href = `verification.html?etape=${etape}&verification=${verification}`;
    }
    
    /**
     * Navigation vers d'autres pages (sortie du SPA)
     */
    navigateToPage(page) {
        console.log(`[SPA ROUTER] Navigation vers ${page} (sortie SPA)`);
        // Sécurisation : s'assurer que page est une string valide
        if (typeof page !== 'string') {
            console.error('[SPA ROUTER] ERREUR: page n\'est pas une string:', page, typeof page);
            console.error('[SPA ROUTER] Stack:', new Error().stack);
            return; // Bloquer navigation invalide
        }
        if (page.includes('[object Object]')) {
            console.error('[SPA ROUTER] ERREUR: page contient [object Object]:', page);
            return; // Bloquer navigation invalide
        }
        window.location.href = page;
    }
}

// Instance globale du routeur
window.spaRouter = new SPARouter();

// Fonctions de convenance globales
window.navigateToEtape = (num, options) => window.spaRouter.navigateToEtape(num, options);
window.navigateToVerification = (etape, verification) => window.spaRouter.navigateToVerification(etape, verification);
window.navigateToPage = (page) => window.spaRouter.navigateToPage(page);

console.log('[SPA ROUTER] Router SPA initialisé et fonctions globales exposées'); 