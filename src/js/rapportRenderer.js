/**
 * 🚀 OPTIMISATION PHASE 2 : Rendu instantané des rapports
 * Génère le DOM du rapport à partir des données pré-calculées en sessionStorage
 */

class RapportRenderer {
    constructor() {
        this.rapportData = null;
        this.startTime = performance.now();
    }

    /**
     * Initialise le renderer avec les données du sessionStorage
     */
    async initialize() {
        try {
            console.log('🚀 [RAPPORT RENDERER] Initialisation...');
            
            // Récupérer les données pré-calculées
            const rapportDataString = sessionStorage.getItem('rapportData');
            if (!rapportDataString) {
                throw new Error('Aucune donnée de rapport pré-calculée trouvée');
            }
            
            this.rapportData = JSON.parse(rapportDataString);
            console.log('🚀 [RAPPORT RENDERER] Données chargées:', {
                rondeId: this.rapportData.rondeId,
                verifications: Object.keys(this.rapportData.verifications).length
            });
            
            return true;
            
        } catch (error) {
            console.error('🚀 [RAPPORT RENDERER] Erreur initialisation:', error);
            return false;
        }
    }

    /**
     * Génère le HTML complet du rapport
     */
    renderRapport() {
        if (!this.rapportData) {
            throw new Error('Renderer non initialisé');
        }

        const startRender = performance.now();
        console.log('🚀 [RAPPORT RENDERER] Début du rendu...');

        // Génération du HTML complet
        const htmlContent = `
            ${this.renderHeader()}
            ${this.renderSummary()}
            ${this.renderVerifications()}
        `;

        const endRender = performance.now();
        console.log(`🚀 [RAPPORT RENDERER] Rendu terminé en ${Math.round(endRender - startRender)}ms`);
        
        return htmlContent;
    }

    /**
     * Génère l'en-tête du rapport
     */
    renderHeader() {
        const { ronde, statistiques } = this.rapportData;
        const dateFormatted = new Date(ronde.dateDebut).toLocaleDateString('fr-FR');

        return `
            <div class="rapport-header">
                <h1>Rapport de Ronde</h1>
                <div class="ronde-details">
                    <div>ID: ${ronde.idLisible}</div>
                    <div>Date: ${dateFormatted}</div>
                    <div>Utilisateur: ${ronde.utilisateur.nom || 'Utilisateur'}</div>
                    <div>Complété: ${statistiques.tauxCompletion}%</div>
                </div>
            </div>
        `;
    }

    /**
     * Génère le résumé des vérifications
     */
    renderSummary() {
        const { statistiques } = this.rapportData;
        
        return `
            <div class="rapport-summary">
                <h3>Résumé</h3>
                <div class="summary-grid">
                    <div class="stat-box">
                        <div class="stat-value">${statistiques.verificationsCompletes}</div>
                        <div class="stat-label">Complétées</div>
                    </div>
                    <div class="stat-box">
                        <div class="stat-value">${statistiques.verificationsPassees}</div>
                        <div class="stat-label">Passées</div>
                    </div>
                    <div class="stat-box">
                        <div class="stat-value">${statistiques.dureeEstimee}min</div>
                        <div class="stat-label">Durée</div>
                    </div>
                </div>
            </div>
            
            <div class="maquette-section" style="margin: 30px 0; text-align: center;">
                <h3>Vue d'ensemble du site</h3>
                    <div class="maquette-container" style="margin: 20px 0; border: none !important; outline: none !important; box-shadow: none !important; text-align:center;">
                    <div id="maquette-placeholder" style="text-align: center; margin: 20px 0;">
                        <p>Maquette 3D du site</p>
                        <p style="font-size: 12px; color: #666;">Chargement en cours...</p>
                    </div>
                </div>
            </div>
        `;
    }

    /**
     * Génère la section des vérifications détaillées
     */
    renderVerifications() {
        const { verifications, configuration } = this.rapportData;
        let htmlContent = '<div class="rapport-verifications"><h3>Vérifications</h3>';

        for (const etape of configuration.etapes) {
            const etapeVerifs = verifications[etape.numero] || {};
            
            htmlContent += `
                <div class="etape-section">
                    <h4>Étape ${etape.numero}: ${etape.nom || 'Étape'}</h4>
                    <div class="verifications-list">
            `;

            for (const verifNum in etapeVerifs) {
                const verifData = etapeVerifs[verifNum];
                const statusClass = verifData.status || 'unknown';
                
                htmlContent += `
                    <div class="verification-item ${statusClass}">
                        <span class="verif-number">${verifNum}</span>
                        <span class="verif-status">${verifData.status || 'Inconnue'}</span>
                        ${verifData.observations ? `<div class="observations">${verifData.observations}</div>` : ''}
                    </div>
                `;
            }

            htmlContent += '</div></div>';
        }

        htmlContent += '</div>';
        return htmlContent;
    }

    /**
     * Injecte le contenu généré dans le DOM et configure les événements
     */
    injectIntoDOM(containerId = 'rapportContainer') {
        const container = document.getElementById(containerId);
        if (!container) {
            throw new Error(`Container ${containerId} non trouvé`);
        }

        console.log('🚀 [RAPPORT RENDERER] Injection dans le DOM...');
        const startInject = performance.now();
        
        // Injection du HTML
        container.innerHTML = this.renderRapport();
        
        const endInject = performance.now();
        console.log(`🚀 [RAPPORT RENDERER] DOM injecté en ${Math.round(endInject - startInject)}ms`);
        
        // Configuration des événements
        this.setupEventListeners();
        
        // Chargement des photos en arrière-plan
        this.loadPhotosInBackground();
        
        // Chargement de la maquette
        this.loadMaquette();
        
        const totalTime = performance.now() - this.startTime;
        console.log(`🚀 [RAPPORT RENDERER] Rapport complet affiché en ${Math.round(totalTime)}ms`);
    }

    /**
     * Configure les événements des boutons
     */
    setupEventListeners() {
        // Bouton export PDF
        const exportPdfBtn = document.getElementById('exportPdfBtn');
        if (exportPdfBtn) {
            exportPdfBtn.addEventListener('click', () => {
                this.exportToPdf();
            });
        }

        // Bouton imprimer
        const printBtn = document.getElementById('printBtn');
        if (printBtn) {
            printBtn.addEventListener('click', () => {
                window.print();
            });
        }
    }

    /**
     * Charge la maquette 3D
     */
    async loadMaquette() {
        try {
            console.log('🏗️ [RAPPORT RENDERER] Chargement de la maquette 3D...');
            
            if (window.electron) {
                const maquetteData = await window.electron.invoke('get-maquette-image');
                if (maquetteData && maquetteData.success && maquetteData.base64) {
                    const maquetteContainer = document.getElementById('maquette-placeholder');
                    if (maquetteContainer) {
                        maquetteContainer.innerHTML = `
                            <img src="data:${maquetteData.mimeType};base64,${maquetteData.base64}" 
                                 alt="Maquette 3D du site" 
                                 style="max-width: 50%; height: auto; border: none !important; outline: none !important; box-shadow: none !important; clip-path: inset(2px round 0); display:inline-block;" />
                        `;
                        console.log('✅ [RAPPORT RENDERER] Maquette 3D chargée avec succès');
                    }
                } else {
                    console.log('⚠️ [RAPPORT RENDERER] Maquette 3D non disponible');
                }
            } else {
                console.warn('API electron non disponible pour la maquette');
            }
        } catch (error) {
            console.warn('Erreur chargement maquette:', error);
        }
    }

    /**
     * Charge les photos en arrière-plan
     */
    async loadPhotosInBackground() {
        const photoItems = document.querySelectorAll('.photo-item[data-photo-path]');
        console.log(`🚀 [RAPPORT RENDERER] Chargement de ${photoItems.length} photos en arrière-plan...`);
        
        for (const photoItem of photoItems) {
            const photoPath = photoItem.dataset.photoPath;
            try {
                // Simulation du chargement - remplacer par l'API réelle
                const dataUrl = await this.loadPhotoDataUrl(photoPath);
                if (dataUrl) {
                    photoItem.innerHTML = `<img src="${dataUrl}" alt="Photo" class="photo-img">`;
                }
            } catch (error) {
                console.warn(`Erreur chargement photo ${photoPath}:`, error);
            }
        }
    }

    /**
     * Charge une photo via IPC (simulation)
     */
    async loadPhotoDataUrl(photoPath) {
        try {
            if (window.electron) {
                return await window.electron.invoke('get-photo-data-url', photoPath);
            } else {
                console.warn('API electron non disponible pour get-photo-data-url');
            }
        } catch (error) {s
            console.warn('Erreur chargement photo:', error);
        }
        return null;
    }

    /**
     * Exporte le rapport en PDF
     */
    async exportToPdf() {
        try {
            console.log('🚀 [RAPPORT RENDERER] Export PDF...');
            if (window.electron) {
                await window.electron.invoke('generate-pdf-from-rapport', {
                    rondeId: this.rapportData.rondeId,
                    html: document.getElementById('rapportContainer').innerHTML
                });
                console.log('🚀 [RAPPORT RENDERER] PDF généré avec succès');
            } else {
                throw new Error('API electron non disponible');
            }
        } catch (error) {
            console.error('Erreur export PDF:', error);
            alert('Erreur lors de l\'export PDF: ' + error.message);
        }
    }
}

// Export global
if (typeof window !== 'undefined') {
    window.RapportRenderer = RapportRenderer;
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = RapportRenderer;
} 