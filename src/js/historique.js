// Polyfills pour les modules Node.js (non disponibles en mode sandbox)
// Ces modules ne sont pas nécessaires dans le renderer process
const path = { join: (...args) => args.join('/') };
const XLSX = { utils: { sheet_to_json: () => [] } };
const fs = { existsSync: () => false, writeFileSync: () => {} };

// Variables globales pour le filtre de date
let dateFilterType = 'custom';
let dateStart = null;
let dateEnd = null;
let flatpickrStart = null;
let flatpickrEnd = null;

// Variables globales pour la pagination et le filtrage
let allRondes = [];
let filteredRondes = [];
let currentPage = 1;
let pageSize = 12;
let totalPages = 1;

// Variables globales pour le tri
let currentSortColumn = null;
let currentSortDirection = 'asc'; // 'asc' ou 'desc'

// Créer des données de test si nécessaire (pour le développement)
function creerDonneesTest() {
    try {
        // Vérifier si des données existent déjà
        const rondes = JSON.parse(localStorage.getItem('rondes') || '[]');
        
        if (rondes.length === 0) {
            console.log('Création de données de test pour l\'historique des rondes');
            
            // Créer quelques rondes de test
            const maintenant = new Date();
            const hier = new Date(maintenant);
            hier.setDate(hier.getDate() - 1);
            
            // Créer une ronde terminée
            const rondeTerminee = {
                id: `${formatDateId(hier)}_1`,
                idLisible: 'A-TEST1',
                dateDebut: getLocalDateTime(),
                dateDernierAcces: getLocalDateTime(),
                statut: 'terminee',
                progression: 100,
                dernierePosition: { etape: 5, verification: 3 }
            };
            
            // Créer une ronde en cours
            const rondeEnCours = {
                id: `${formatDateId(maintenant)}_2`,
                idLisible: 'A-TEST2',
                dateDebut: getLocalDateTime(),
                dateDernierAcces: getLocalDateTime(),
                statut: 'en-cours',
                progression: 60,
                dernierePosition: { etape: 2, verification: 1 }
            };
            
            // Sauvegarder les rondes
            sauvegarderRonde(rondeTerminee);
            sauvegarderRonde(rondeEnCours);
            
            console.log('Données de test créées avec succès');
            return true;
        }
        return false;
    } catch (error) {
        console.error('Erreur lors de la création des données de test:', error);
        return false;
    }
}

// Fonction utilitaire pour formater la date pour l'ID
function formatDateId(date) {
    return date.toISOString().split('T')[0].replace(/-/g, '_');
}

// Charger l'historique des rondes
async function chargerHistoriqueRondes() {
    try {
        console.log('📋 [HISTORIQUE] Chargement de l\'historique des rondes...');
        
        // Récupérer l'utilisateur connecté
        const userRaw = localStorage.getItem('user');
        const appMode = localStorage.getItem('app_mode') || 'online';
        let user = {};
        let userId = null;
        let userEmail = null;
        
        if (userRaw) {
            try {
                user = JSON.parse(userRaw);
            } catch (e) {
                console.error('❌ [HISTORIQUE] Erreur de parsing user:', userRaw, e);
                user = {};
            }
            
            // En mode offline, utiliser l'email au lieu de l'ID
            if (appMode === 'offline') {
                userEmail = user.email || localStorage.getItem('offline_user_email');
                userId = userEmail; // Passer l'email comme userId en mode offline
            } else {
                // Try all possible keys for user id
                userId = user.id || user.userId || user._id || user.ID || user.userid || null;
            }
        }
        
        // Fallback: try to get userId directly from localStorage if present
        if (!userId && appMode !== 'offline') {
            userId = localStorage.getItem('userId') || localStorage.getItem('userid') || null;
        }
        
        // En mode offline, fallback vers l'email
        if (!userId && appMode === 'offline') {
            userEmail = localStorage.getItem('offline_user_email');
            userId = userEmail;
        }
        
        console.log('[HISTORIQUE] userRaw:', userRaw);
        console.log('[HISTORIQUE] user parsed:', user);
        console.log('[HISTORIQUE] appMode:', appMode);
        console.log('[HISTORIQUE] userId resolved:', userId);
        
        if (!userId) {
            console.error('❌ [HISTORIQUE] Aucun user_id/email trouvé, impossible de charger les rondes. user:', user);
            document.getElementById('emptyState').style.display = 'block';
            document.getElementById('rondesList').style.display = 'none';
            return;
        }
        console.log('👤 [HISTORIQUE] Utilisateur connecté:', user);
        
        // Récupérer les rondes depuis la base de données via IPC
        let rondes = [];
        
        if (window.electron && window.electron.invoke) {
            console.log('🔌 [HISTORIQUE] Appel IPC pour récupérer les rondes...');
            const result = await window.electron.invoke('get-rondes-historique', userId);
            
            if (result && result.success) {
                rondes = result.rondes;
                console.log(`✅ [HISTORIQUE] ${rondes.length} rondes récupérées depuis la base de données`);
            } else {
                console.error('❌ [HISTORIQUE] Erreur lors de la récupération des rondes:', result?.error);
                throw new Error(result?.error || 'Erreur lors de la récupération des rondes');
            }
        } else {
            console.warn('⚠️ [HISTORIQUE] IPC non disponible, utilisation du localStorage...');
            
            // Fallback vers l'ancienne méthode avec localStorage
            // IMPORTANT : En mode offline, ne pas utiliser localStorage car il peut contenir des rondes online
            if (appMode === 'offline') {
                console.error('❌ [HISTORIQUE] Mode offline mais IPC non disponible - impossible de charger les rondes');
                rondes = [];
            } else {
                rondes = JSON.parse(localStorage.getItem('rondes') || '[]');
            }
            
            // Filtrer les rondes par opérateur (utilisateur connecté)
            let nomOperateur = '';
            if (user && user.prenom && user.nom) {
                nomOperateur = user.prenom + ' ' + user.nom;
            }
            if (nomOperateur) {
                rondes = rondes.filter(r => r.operateur === nomOperateur);
            }
        }
        
        // Formater les données pour l'affichage
        const rondesFormatees = rondes.map(ronde => ({
            id: ronde.id_lisible || ronde.id,
            id_lisible: ronde.id_lisible || ronde.id,
            dateDebut: ronde.date_debut || ronde.dateDebut,
            dateFin: ronde.date_fin || ronde.dateFin,
            statut: ronde.statut || 'en-cours',
            progression: ronde.progression || 0,
            type: ronde.type_nom || ronde.type || 'Type inconnu',
            type_nom: ronde.type_nom || ronde.type || 'Type inconnu',
            operateur: ronde.operateur || `${user.prenom || ''} ${user.nom || ''}`.trim(),
            commentaire: ronde.commentaire || '',
            derniereEtape: ronde.derniere_etape || ronde.derniereEtape,
            derniereVerification: ronde.derniere_verification || ronde.derniereVerification,
            verificationsData: ronde.verifications_data || ronde.verifications || {},
            dateModification: ronde.date_modification || ronde.dateDernierAcces || ronde.dateDebut,
            date_modification: ronde.date_modification || ronde.dateDernierAcces || ronde.dateDebut,
            date_debut: ronde.date_debut || ronde.dateDebut,
            rapport_valide: ronde.rapport_valide // AJOUT DU CHAMP MANQUANT
        }));
        
        console.log('📋 [HISTORIQUE] Rondes formatées:', rondesFormatees.map(r => ({
            id: r.id,
            type: r.type,
            statut: r.statut,
            progression: r.progression,
            date: r.dateDebut,
            valide: r.valide,
            rapport_valide: r.rapport_valide
        })));
        
        // Sauvegarder les rondes dans localStorage pour les filtres
        localStorage.setItem('rondes', JSON.stringify(rondesFormatees));
        console.log('💾 Rondes sauvegardées dans localStorage pour les filtres');
        
        // Exclure les rondes validées (progression 100 ou statut terminé) de l'historique
        const rondesNonValidees = rondesFormatees.filter(r => {
            const progression = parseInt(r.progression || 0, 10);
            const statut = r.statut || '';
            const estTerminee = progression === 100 || statut === 'terminee' || statut === 'terminée' || statut === 'completed';
            const rv = r.rapport_valide;
            const estValidee = rv === true || rv === 'true' || rv === 't' || rv === 1;
            return !(estTerminee && estValidee);
        });
        
        // Initialiser les données pour la pagination
        allRondes = rondesNonValidees.sort((a, b) => new Date(b.dateModification) - new Date(a.dateModification));
        filteredRondes = [...allRondes];
        
        // Afficher les rondes avec pagination
        if (allRondes.length === 0) {
            document.getElementById('emptyState').style.display = 'block';
            document.getElementById('rondesList').style.display = 'none';
            document.getElementById('pagination').style.display = 'none';
        } else {
            afficherRondesPaginees();
        }
        
        // Mettre à jour les statistiques
        updateStats(rondesFormatees);
        
        // Afficher toutes les rondes sans filtres
        filtrerRondes();
        
        // Initialiser les filtres
        initDatePickers();
        initDateFilterOptions();
        //ajouterEcouteursEvenements(); // supprimé car plus nécessaire
        
        // Initialiser la barre de recherche après chargement des données
        initializeSearch();
        
    } catch (error) {
        console.error('❌ [HISTORIQUE] Erreur lors du chargement de l\'historique des rondes:', error);
        document.getElementById('rondesList').innerHTML = `
            <div class="error-message">
                <p>Une erreur est survenue lors du chargement des données. Veuillez réessayer.</p>
                <button onclick="location.reload()" class="btn-secondary">Recharger la page</button>
            </div>
        `;
    }
}

// Initialiser les sélecteurs de date
function initDatePickers() {
    try {
        console.log('🔍 [INIT DATE] Initialisation des sélecteurs de date...');
        
        // Utiliser les éléments natifs de date HTML5
        const dateStartElement = document.getElementById('dateStart');
        const dateEndElement = document.getElementById('dateEnd');
        const searchInputEl = document.getElementById('searchInput');
        const filterStatutEl = document.getElementById('filterStatut');
        const filterTypeEl = document.getElementById('filterType');
        
        if (!dateStartElement || !dateEndElement) {
            // Les éléments de date n'existent plus, on ne fait rien
            return;
        }

        // Anti-blocage générique sur les champs de filtre
        [dateStartElement, dateEndElement, searchInputEl, filterStatutEl, filterTypeEl]
            .filter(Boolean)
            .forEach((el) => {
                try {
                    el.removeAttribute('disabled');
                    el.readOnly = false;
                    el.style.pointerEvents = 'auto';
                    const obs = new MutationObserver(() => {
                        if (el.disabled || el.readOnly || getComputedStyle(el).pointerEvents === 'none') {
                            console.warn('[FILTER INPUT] Réactivation automatique', el.id || el.name || el.className);
                            el.disabled = false;
                            el.readOnly = false;
                            el.style.pointerEvents = 'auto';
                        }
                    });
                    obs.observe(el, { attributes: true, attributeFilter: ['disabled','readonly','style','class'] });
                } catch (_) {}
            });
        
        // Définir la date maximale à aujourd'hui
        const today = new Date();
        const todayISO = today.toISOString().split('T')[0]; // Format YYYY-MM-DD
        
        dateStartElement.setAttribute('max', todayISO);
        dateEndElement.setAttribute('max', todayISO);
        
        // Ajouter les écouteurs d'événements
        dateStartElement.addEventListener('change', function() {
            console.log('🔍 [INIT DATE] Date de début changée:', this.value);
            if (this.value) {
                // Mettre à jour la date minimale du datepicker de fin
                dateEndElement.setAttribute('min', this.value);
                dateStart = new Date(this.value);
                selectDateOption('custom');
                console.log('🔍 [INIT DATE] Filtre appliqué après changement date début');
            } else {
                dateStart = null;
                selectDateOption('custom');
            }
        });
        
        dateEndElement.addEventListener('change', function() {
            console.log('🔍 [INIT DATE] Date de fin changée:', this.value);
            if (this.value) {
                // Mettre à jour la date maximale du datepicker de début
                dateStartElement.setAttribute('max', this.value);
                dateEnd = new Date(this.value);
                selectDateOption('custom');
                console.log('🔍 [INIT DATE] Filtre appliqué après changement date fin');
            } else {
                dateEnd = null;
                selectDateOption('custom');
                // Réinitialiser la date maximale du datepicker de début à aujourd'hui
                dateStartElement.setAttribute('max', todayISO);
            }
        });
        
        console.log('✅ [INIT DATE] Sélecteurs de date initialisés avec succès');
    } catch (error) {
        console.error('❌ [INIT DATE] Erreur lors de l\'initialisation des sélecteurs de date:', error);
    }
}

// Initialiser les options de filtre de date rapide
function initDateFilterOptions() {
    try {
        // Ajouter les écouteurs pour les options de date
        const options = document.querySelectorAll('.date-option');
        options.forEach(option => {
            option.addEventListener('click', function() {
                const filterType = this.getAttribute('data-filter');
                selectDateOption(filterType);
                setDateRangeForOption(filterType);
            });
        });
        
        // Bouton de réinitialisation
        const resetButton = document.getElementById('resetDateFilter');
        if (resetButton) {
            resetButton.addEventListener('click', resetDateFilter);
        }
        
        console.log('Options de filtre de date initialisées avec succès');
    } catch (error) {
        console.error('Erreur lors de l\'initialisation des options de filtre de date:', error);
    }
}

// Sélectionner une option de filtre de date
function selectDateOption(filterType) {
    dateFilterType = filterType;
    
    // Mettre à jour l'affichage des options
    const options = document.querySelectorAll('.date-option');
    options.forEach(option => {
        if (option.getAttribute('data-filter') === filterType) {
            option.classList.add('active');
        } else {
            option.classList.remove('active');
        }
    });
}

// Définir la plage de dates en fonction de l'option sélectionnée
function setDateRangeForOption(filterType) {
    console.log("🔍 [FILTRE DATE] Filtre sélectionné:", filterType);
    
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    
    // Réinitialiser les dates
    dateStart = null;
    dateEnd = null;
    
    // Formater les dates pour les inputs (YYYY-MM-DD)
    const formatDateForInput = (date) => {
        if (!date) return '';
        const year = date.getFullYear();
        const month = String(date.getMonth() + 1).padStart(2, '0');
        const day = String(date.getDate()).padStart(2, '0');
        return `${year}-${month}-${day}`;
    };
    
    try {
        const dateStartElement = document.getElementById('dateStart');
        const dateEndElement = document.getElementById('dateEnd');
        
        if (!dateStartElement || !dateEndElement) {
            console.error('❌ [FILTRE DATE] Éléments de date non trouvés');
            return;
        }
        
        switch (filterType) {
            case 'today':
                dateStart = new Date(today);
                dateEnd = new Date(today);
                break;
                
            case 'yesterday':
                const yesterday = new Date(today);
                yesterday.setDate(yesterday.getDate() - 1);
                dateStart = yesterday;
                dateEnd = yesterday;
                break;
                
            case 'thisWeek':
                dateStart = getFirstDayOfWeek(today);
                dateEnd = new Date(today);
                break;
                
            case 'lastWeek':
                const lastWeekEnd = getFirstDayOfWeek(today);
                lastWeekEnd.setDate(lastWeekEnd.getDate() - 1);
                const lastWeekStart = getFirstDayOfWeek(lastWeekEnd);
                dateStart = lastWeekStart;
                dateEnd = lastWeekEnd;
                break;
                
            case 'thisMonth':
                dateStart = new Date(today.getFullYear(), today.getMonth(), 1);
                dateEnd = new Date(today);
                break;
                
            case 'lastMonth':
                const lastMonthEnd = new Date(today.getFullYear(), today.getMonth(), 0);
                const lastMonthStart = new Date(lastMonthEnd.getFullYear(), lastMonthEnd.getMonth(), 1);
                dateStart = lastMonthStart;
                dateEnd = lastMonthEnd;
                break;
                
            case 'custom':
                // Pour custom, on garde les valeurs actuelles des inputs
                if (dateStartElement.value) {
                    dateStart = new Date(dateStartElement.value);
                }
                if (dateEndElement.value) {
                    dateEnd = new Date(dateEndElement.value);
                }
                break;
        }
        
        console.log("🔍 [FILTRE DATE] Dates sélectionnées:", {
            dateStart: dateStart ? dateStart.toISOString().split('T')[0] : 'null',
            dateEnd: dateEnd ? dateEnd.toISOString().split('T')[0] : 'null'
        });
        
        // Mettre à jour les champs de date
        dateStartElement.value = formatDateForInput(dateStart);
        dateEndElement.value = formatDateForInput(dateEnd);
        
        // S'assurer que la plage de dates est valide
        if (dateStart && dateEnd) {
            dateEndElement.setAttribute('min', formatDateForInput(dateStart));
            dateStartElement.setAttribute('max', formatDateForInput(dateEnd));
        }
        
        // Appliquer le filtre immédiatement
        console.log("🔍 [FILTRE DATE] Plus de filtrage - affichage simple");
        filtrerRondes();
        
    } catch (error) {
        console.error('❌ [FILTRE DATE] Erreur lors de la mise à jour des dates:', error);
    }
}

// Obtenir le premier jour de la semaine (lundi)
function getFirstDayOfWeek(date) {
    const d = new Date(date);
    const day = d.getDay(); // 0 = dimanche, 1 = lundi, etc.
    const diff = d.getDate() - day + (day === 0 ? -6 : 1); // Ajuster si dimanche
    return new Date(d.getFullYear(), d.getMonth(), diff);
}

// Réinitialiser le filtre de date
function resetDateFilter() {
    dateFilterType = 'custom';
    dateStart = null;
    dateEnd = null;
    
    // Réinitialiser les champs de date
    try {
        const dateStartElement = document.getElementById('dateStart');
        const dateEndElement = document.getElementById('dateEnd');
        
        if (dateStartElement) dateStartElement.value = '';
        if (dateEndElement) dateEndElement.value = '';
        
        // Réinitialiser les attributs min/max
        const today = new Date().toISOString().split('T')[0];
        if (dateStartElement) dateStartElement.setAttribute('max', today);
        if (dateEndElement) {
            dateEndElement.setAttribute('max', today);
            dateEndElement.removeAttribute('min');
        }
    } catch (e) {
        console.error('Erreur lors de la réinitialisation des sélecteurs de date:', e);
    }
    
    // Réinitialiser les options
    selectDateOption('custom');
    
    // Afficher toutes les rondes
    filtrerRondes();
}

// Appliquer le filtre de date
function applyDateFilter() {
    // Afficher toutes les rondes
    filtrerRondes();
}

// Générer les options du filtre par semaine
function genererOptionsSemaines(rondes) {
    const semaines = new Set();
    
    rondes.forEach(ronde => {
        const date = new Date(ronde.dateDebut);
        const debutSemaine = getDebutSemaine(date);
        semaines.add(debutSemaine.toISOString().split('T')[0]);
    });
    
    const selectSemaine = document.getElementById('filterSemaine');
    if (!selectSemaine) return;
    
    // Supprimer les options existantes sauf la première
    while (selectSemaine.options.length > 1) {
        selectSemaine.remove(1);
    }
    
    // Trier les semaines (la plus récente en premier)
    [...semaines].sort().reverse().forEach(semaine => {
        const option = document.createElement('option');
        option.value = semaine;
        option.textContent = `Semaine du ${formatDate(semaine)}`;
        selectSemaine.appendChild(option);
    });
}

// Obtenir le premier jour de la semaine d'une date
function getDebutSemaine(date) {
    const d = new Date(date);
    const jour = d.getDay();
    const diff = d.getDate() - jour + (jour === 0 ? -6 : 1); // Ajuster si dimanche
    return new Date(d.setDate(diff));
}

// Formater une date pour l'affichage (date seulement)
function formatDate(dateString) {
    const options = { 
        day: '2-digit', 
        month: '2-digit', 
        year: 'numeric',
        // timeZone supprimé pour utiliser l'heure locale
    };
    return new Date(dateString).toLocaleDateString('fr-FR', options);
}

// Formater une date avec l'heure (CORRIGÉ - timezone Europe/Paris)
function formatDateTime(dateString) {
    if (!dateString) return 'Date inconnue';
    
    const options = { 
        day: '2-digit', 
        month: '2-digit', 
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        // timeZone supprimé pour utiliser l'heure locale
    };
    return new Date(dateString).toLocaleString('fr-FR', options);
}

// Créer une date locale française pour stockage (CORRIGÉ - plus de UTC)
function createLocalDate() {
    return getLocalDateTime();
}

// Mettre à jour les statistiques
function updateStats(rondes) {
    const totalRondes = document.getElementById('totalRondes');
    const rondesTerminees = document.getElementById('rondesTerminees');
    const rondesEnCours = document.getElementById('rondesEnCours');
    
    if (!totalRondes || !rondesTerminees || !rondesEnCours) {
        console.warn('⚠️ Éléments de statistiques non trouvés');
        return;
    }
    
    const total = rondes.length;
    let terminees = 0;
    let enCours = 0;
    
    rondes.forEach(ronde => {
        let statut = ronde.statut || 'en_cours';
        // Normaliser les statuts
        if (statut === 'en_cours' || statut === 'en-cours') {
            enCours++;
        } else if (statut === 'terminee' || statut === 'terminée' || statut === 'completed') {
            terminees++;
        } else {
            // Par défaut, considérer comme en cours
            enCours++;
        }
    });
    
    totalRondes.textContent = total;
    rondesTerminees.textContent = terminees;
    rondesEnCours.textContent = enCours;
    
    console.log(`📊 Statistiques mises à jour - Total: ${total}, Terminées: ${terminees}, En cours: ${enCours}`);
}

// Filtrer les rondes
// Fonction de filtrage COPIÉE EXACTEMENT de rapports.js et adaptée pour les rondes
// Fonction simple pour afficher toutes les rondes sans filtrage
function afficherToutesLesRondes(searchTerm = '') {
    // Afficher toutes les rondes disponibles (sauf celles validées) avec recherche optionnelle
    filteredRondes = allRondes.filter(ronde => {
        // Toujours masquer les rondes validées (elles vont dans Rapports)
        const rv = ronde.rapport_valide;
        const estValidee = rv === true || rv === 'true' || rv === 't' || rv === 1;
        const progressionNum = parseInt(ronde.progression || 0, 10);
        const estTerminee = progressionNum === 100 || ronde.statut === 'terminee' || ronde.statut === 'terminée' || ronde.statut === 'completed';
        
        // Ne masquer que les rondes terminées ET validées
        const pasValidee = !(estValidee && estTerminee);
        
        // Si pas de terme de recherche, retourner le filtre de base
        if (!searchTerm) {
            return pasValidee;
        }
        
        // Appliquer le filtre de recherche
        const terme = searchTerm.toLowerCase();
        const correspondance = (
            (ronde.id_lisible || '').toLowerCase().includes(terme) ||
            (ronde.type_nom || '').toLowerCase().includes(terme) ||
            (ronde.utilisateur || '').toLowerCase().includes(terme) ||
            (ronde.site || '').toLowerCase().includes(terme) ||
            (ronde.commentaire || '').toLowerCase().includes(terme) ||
            (ronde.statut || '').toLowerCase().includes(terme)
        );
        
        return pasValidee && correspondance;
    });
    
    // Réinitialiser la pagination
    currentPage = 1;
    
    // Log pour debug
    console.log('[RECHERCHE] filteredRondes:', filteredRondes);
    
    // Afficher les résultats (forcer le rafraîchissement)
    afficherRondesPaginees();
    
    // Mettre à jour les statistiques
    updateStats(filteredRondes);
}

// Plus de fonction populerFiltres - affichage simple sans filtres

// Fonction pour afficher les résultats du filtrage
function afficherResultatsFiltrage() {
    const emptyState = document.getElementById('emptyState');
    const rondesList = document.getElementById('rondesList');
    const pagination = document.getElementById('pagination');
    
    // Vérifier s'il y a des filtres actifs
    const searchTerm = document.getElementById('searchInput')?.value?.toLowerCase().trim() || '';
    const filterStatut = document.getElementById('filterStatut')?.value || 'all';
    const filterType = document.getElementById('filterType')?.value || 'all';
    const hasActiveFilters = searchTerm || 
                           filterStatut !== 'all' || 
                           filterType !== 'all' || 
                           dateStart || 
                           dateEnd;
    
    if (filteredRondes.length === 0 && hasActiveFilters) {
        // Aucun résultat avec des filtres actifs - cacher le tableau et afficher le message
        if (emptyState) {
            emptyState.style.display = 'block';
            // S'assurer que le message est bien visible
            emptyState.innerHTML = `
                <div style="text-align: center; padding: 2rem; color: #666;">
                    <i class="fas fa-search" style="font-size: 2rem; margin-bottom: 1rem; color: #ccc;"></i>
                    <p style="font-size: 1.1rem; margin: 0;">Aucune ronde trouvée</p>
                    <p style="font-size: 0.9rem; margin: 0.5rem 0 0 0; color: #999;">
                        Aucune ronde ne correspond à vos critères de recherche
                    </p>
                </div>
            `;
        }
        
        if (rondesList) {
            rondesList.style.display = 'none';
            // Vider complètement le contenu du tableau
            const tableBody = rondesList.querySelector('tbody');
            if (tableBody) {
                tableBody.innerHTML = '';
            }
        }
        
        if (pagination) pagination.style.display = 'none';
        console.log('📭 [FILTRAGE] Aucune ronde trouvée avec les filtres actifs - tableau vidé');
    } else {
        // Afficher les rondes (même si c'est 0, mais sans filtres actifs)
        if (emptyState) emptyState.style.display = 'none';
        if (rondesList) rondesList.style.display = 'block';
        if (pagination) pagination.style.display = 'block';
        afficherRondesPaginees();
        console.log(`📋 [FILTRAGE] Affichage de ${filteredRondes.length} rondes`);
    }
}

// Fonction pour voir la synthèse d'une ronde
function voirSynthese(rondeId) {
    console.log(`👁️ [SYNTHESE] Ouverture de la synthèse pour la ronde "${rondeId}"`);
    
    if (!rondeId) {
        console.error('❌ [SYNTHESE] ID de ronde manquant pour voir la synthèse');
        return;
    }
    
    // NOUVEAU : Sauvegarder l'ID de la ronde dans localStorage et naviguer vers le rapport
    localStorage.setItem('rondeActuelleIdLisible', rondeId);
    console.log(`💾 [SYNTHESE] ID de ronde sauvegardé dans localStorage: "${rondeId}"`);
    
    // Naviguer vers la page de rapport avec l'ID en paramètre
    window.location.href = `rapport_ronde.html?rondeId=${encodeURIComponent(rondeId)}`;
    
    // ANCIEN CODE : Appel IPC (désactivé temporairement)
    /*
    try {
        if (window.electron && window.electron.invoke) {
            console.log(`🔌 [SYNTHESE] Appel IPC get-rapport-pdf pour la ronde "${rondeId}"`);
            window.electron.invoke('get-rapport-pdf', { rondeId }).then(async (result) => {
                if (result && result.success && result.buffer && result.filename) {
                    // Ouvrir le PDF via un handler IPC (mode sandbox)
                    if (window.electron && window.electron.invoke) {
                        await window.electron.invoke('open-pdf-file', {
                            buffer: result.buffer,
                            filename: result.filename
                        });
                    } else {
                        // Fallback : télécharger le PDF
                        const blob = new Blob([result.buffer], { type: 'application/pdf' });
                        const url = URL.createObjectURL(blob);
                        const link = document.createElement('a');
                        link.href = url;
                        link.download = result.filename;
                        link.click();
                        URL.revokeObjectURL(url);
                    }
                } else if (result && result.success === false && result.error) {
                    // Afficher un message utilisateur simple + bouton HTML
                    afficherNotificationUtilisateur(result.error, rondeId);
                                } else {
                    afficherNotificationUtilisateur('Impossible de récupérer le PDF du rapport.', rondeId);
                }
            }).catch((err) => {
                afficherNotificationUtilisateur('Impossible de récupérer le PDF du rapport.', rondeId);
            });
        } else {
            afficherNotificationUtilisateur('Fonctionnalité non disponible hors Electron.', rondeId);
        }
    } catch (error) {
        afficherNotificationUtilisateur('Une erreur est survenue lors de l\'accès à la synthèse.', rondeId);
    }
    */
}
        
// Fonction pour afficher une notification utilisateur simple et centrée
function afficherNotificationUtilisateur(message, rondeId) {
    const notification = document.createElement('div');
    notification.style.cssText = `
        position: fixed;
        top: 50%;
        left: 50%;
        transform: translate(-50%, -50%);
        background: white;
        border: 2px solid #007bff;
        border-radius: 12px;
        padding: 25px;
        max-width: 450px;
        width: 90%;
        box-shadow: 0 10px 30px rgba(0,0,0,0.3);
        z-index: 10000;
        font-family: 'Segoe UI', sans-serif;
        text-align: center;
    `;
        
    // Overlay sombre en arrière-plan
    const overlay = document.createElement('div');
    overlay.style.cssText = `
        position: fixed;
        top: 0;
        left: 0;
        width: 100%;
        height: 100%;
        background: rgba(0,0,0,0.5);
        z-index: 9999;
    `;
    
    notification.innerHTML = `
        <div style="margin-bottom: 15px; font-weight: 600; color: #007bff; font-size: 18px;">
            📄 Rapport non disponible
                        </div>
        <div style="margin-bottom: 20px; color: #333; font-size: 15px; line-height: 1.4;">
            ${message}
                    </div>
        <div style="display: flex; gap: 15px; justify-content: center;">
            <button onclick="window.ouvrirRapportHTML && window.ouvrirRapportHTML('${rondeId}'); this.parentElement.parentElement.parentElement.remove(); this.parentElement.parentElement.remove()" 
                    style="background: #007bff; color: white; border: none; padding: 12px 24px; border-radius: 6px; cursor: pointer; font-weight: 600; font-size: 14px;">
                Ouvrir le rapport HTML
            </button>
            <button onclick="this.parentElement.parentElement.parentElement.remove(); this.parentElement.parentElement.remove()" 
                    style="background: #6c757d; color: white; border: none; padding: 12px 24px; border-radius: 6px; cursor: pointer; font-weight: 600; font-size: 14px;">
                Fermer
                        </button>
                    </div>
    `;
    document.body.appendChild(overlay);
    document.body.appendChild(notification);
    setTimeout(() => {
        if (notification.parentElement) notification.remove();
        if (overlay.parentElement) overlay.remove();
    }, 10000);
    }
    
// Exposer la fonction globalement
window.ouvrirRapportHTML = ouvrirRapportHTML;
window.afficherNotificationUtilisateur = afficherNotificationUtilisateur;

// Fonction pour gérer les actions sur une ronde
async function actionRonde(action, rondeId) {
    console.log(`🔍 [ACTION] Action "${action}" demandée pour la ronde "${rondeId}"`);
    console.log(`🔍 [ACTION DEBUG] Type de rondeId:`, typeof rondeId, `Valeur exacte:`, JSON.stringify(rondeId));
    
    if (!rondeId) {
        console.error('❌ [ACTION] ID de ronde manquant pour l\'action:', action);
        return;
    }

    try {
        switch (action) {
            case 'synthese':
                console.log(`👁️ [ACTION] Ouverture de la synthèse pour la ronde "${rondeId}"`);
                voirSynthese(rondeId);
                break;
            case 'reprendre':
                console.log(`▶️ [ACTION] Reprise de la ronde "${rondeId}"`);
                await reprendreRonde(rondeId);
                break;
            default:
                console.error('❌ [ACTION] Action non reconnue:', action);
        }
    } catch (error) {
        console.error('❌ [ACTION] Erreur lors de l\'exécution de l\'action:', error);
        alert('Une erreur est survenue lors de l\'exécution de l\'action.');
    }
}

// NOUVELLE FONCTION : Reprendre une ronde depuis la base de données
async function reprendreRonde(rondeId) {
    try {
        console.log('🔄 [REPRISE] Début de la reprise de la ronde:', rondeId);
        console.log('🔄 [REPRISE DEBUG] Type de rondeId:', typeof rondeId, 'Valeur exacte:', JSON.stringify(rondeId));
        
        // Récupérer les données de la ronde depuis la base de données
        let rondeData = null;
        
        if (window.electron && window.electron.invoke) {
            console.log('🔌 [REPRISE] Appel IPC pour récupérer la ronde...');
            const result = await window.electron.invoke('get-ronde-pour-reprise', rondeId);
            
            if (result && result.success) {
                rondeData = result.ronde;
                console.log('✅ [REPRISE] Ronde récupérée depuis la base de données:', rondeData.id_lisible);
            } else {
                console.error('❌ [REPRISE] Erreur lors de la récupération de la ronde:', result?.error);
                throw new Error(result?.error || 'Erreur lors de la récupération de la ronde');
            }
        } else {
            console.warn('⚠️ [REPRISE] IPC non disponible, utilisation du localStorage...');
            
            // Fallback vers l'ancienne méthode avec localStorage
            const rondes = JSON.parse(localStorage.getItem('rondes') || '[]');
            rondeData = rondes.find(r => r.id === rondeId);
            
            if (!rondeData) {
                throw new Error('Ronde non trouvée dans le localStorage');
            }
        }
        
        // Préparer les données pour la reprise
        const donneesReprise = {
            rondeId: rondeData.id_lisible || rondeData.id,
            typeId: rondeData.type_id,
            typeNom: rondeData.type_nom,
            typeFichier: rondeData.type_fichier,
            derniereEtape: rondeData.derniere_etape || rondeData.derniereEtape || 1,
            derniereVerification: rondeData.derniere_verification || rondeData.derniereVerification || 0,
            verificationsData: rondeData.verifications_data || rondeData.verificationsData || {},
            progression: rondeData.progression || 0,
            statut: rondeData.statut || 'en-cours',
            commentaire: rondeData.commentaire || '',
            dateDebut: rondeData.date_debut || rondeData.dateDebut,
            heureDebut: rondeData.heure_debut || rondeData.heureDebut
        };
        
        console.log('📋 [REPRISE] Données de reprise préparées:', {
            rondeId: donneesReprise.rondeId,
            type: donneesReprise.typeNom,
            derniereEtape: donneesReprise.derniereEtape,
            derniereVerification: donneesReprise.derniereVerification,
            progression: donneesReprise.progression
        });
        
        // Sauvegarder les données de reprise dans le localStorage pour la page de vérification
        localStorage.setItem('reprise_ronde_data', JSON.stringify(donneesReprise));
        
        // Synchroniser immédiatement l'ID de la ronde pour éviter toute ancienne valeur
        // ✅ STANDARDISATION : Un seul ID au format A-XXXX
        localStorage.setItem('rondeActuelleId', donneesReprise.rondeId);
        localStorage.removeItem('rondeActuelleIdLisible'); // Nettoyer l'ancien
        
        // Sauvegarder les vérifications dans le localStorage au bon format
        if (donneesReprise.verificationsData && Object.keys(donneesReprise.verificationsData).length > 0) {
            // Récupérer les vérifications existantes
            const allVerifications = JSON.parse(localStorage.getItem('verifications') || '{}');
            
            // Restaurer les vérifications de cette ronde
            allVerifications[donneesReprise.rondeId] = donneesReprise.verificationsData;
            
            // Sauvegarder le tout
            localStorage.setItem('verifications', JSON.stringify(allVerifications));
            
            console.log('✅ [REPRISE] Vérifications restaurées dans le localStorage:', {
                rondeId: donneesReprise.rondeId,
                nombreEtapes: Object.keys(donneesReprise.verificationsData).length,
                totalVerifications: Object.values(donneesReprise.verificationsData).reduce((total, etape) => 
                    total + Object.keys(etape).length, 0
                )
            });
        } else {
            console.log('ℹ️ [REPRISE] Aucune vérification à restaurer pour cette ronde');
        }
        
        // Rediriger vers la page des étapes avec les paramètres de reprise
        const url = `etape.html?rondeId=${donneesReprise.rondeId}&etape=${donneesReprise.derniereEtape}&reprise=true`;
        console.log('🔄 [REPRISE] Redirection vers:', url);
        console.log('🔄 [REPRISE] URL complète construite:', window.location.origin + '/' + url);
        console.log('🔄 [REPRISE] Données utilisées pour l\'URL:', {
            rondeIdOriginal: rondeId,
            rondeIdDonnees: donneesReprise.rondeId,
            etape: donneesReprise.derniereEtape
        });
        window.location.href = url;
        
    } catch (error) {
        console.error('❌ [REPRISE] Erreur lors de la reprise de la ronde:', error);
        alert(`Erreur lors de la reprise de la ronde: ${error.message}`);
    }
}

// Fonction pour vérifier l'état du stockage
function verifierStockage() {
    console.log('=== Vérification du stockage ===');
    
    // Vérifier les rondes
    const rondes = JSON.parse(localStorage.getItem('rondes') || '[]');
    console.log('Nombre de rondes stockées:', rondes.length);
    console.log('Détail des rondes:', rondes);
    
    // Vérifier les rapports supprimés
    const rapportsSupprimés = JSON.parse(localStorage.getItem('elementsSupprimesRapports') || '[]');
    console.log('Nombre de rapports supprimés:', rapportsSupprimés.length);
    
    // Afficher tout le contenu du localStorage
    console.log('=== Contenu complet du localStorage ===');
    for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        // Log de localStorage supprimé
    }
}

// Appeler la vérification au chargement
window.addEventListener('DOMContentLoaded', async () => {
    console.log('Initialisation de la page historique...');
    // Synchronisation globale des rondes
    try {
        const rondes = JSON.parse(localStorage.getItem('rondes') || '[]');
        if (window.electron && window.electron.invoke) {
            const syncs = [];
            for (const ronde of rondes) {
                syncs.push(window.electron.invoke('saveRondeData', ronde));
            }
            await Promise.all(syncs);
            console.log('Synchronisation globale des rondes avec Electron effectuée.');
        }
    } catch (e) {
        console.warn('Synchronisation globale échouée:', e);
    }
    verifierStockage();
    chargerHistoriqueRondes();
    // Mettre à jour le badge de la corbeille
    updateTrashBadge();
});

// Exposer les fonctions pour l'accès global
window.actionRonde = actionRonde;
window.voirSynthese = voirSynthese;
window.resetDateFilter = resetDateFilter;

// Fonction pour sauvegarder une ronde
async function sauvegarderRonde(ronde) {
    try {
        // Récupérer les rondes existantes
        let rondes = JSON.parse(localStorage.getItem('rondes') || '[]');
        
        // Vérifier si la ronde existe déjà
        const index = rondes.findIndex(r => r.id === ronde.id);
        
        if (index !== -1) {
            // Mettre à jour la ronde existante
            rondes[index] = { ...rondes[index], ...ronde };
            if (ronde.verifications || ronde.progression || ronde.statut) {
                rondes[index].dateDernierAcces = getLocalDateTime();
                localStorage.setItem(`ronde_${ronde.id}_dateDernierAcces`, rondes[index].dateDernierAcces);
            }
        } else {
            if (!ronde.dateDernierAcces) {
                ronde.dateDernierAcces = ronde.dateDebut;
            }
            rondes.push(ronde);
            localStorage.setItem(`ronde_${ronde.id}_dateDebut`, ronde.dateDebut);
            localStorage.setItem(`ronde_${ronde.id}_dateDernierAcces`, ronde.dateDernierAcces);
        }
        localStorage.setItem('rondes', JSON.stringify(rondes));
        console.log('Ronde sauvegardée avec succès:', ronde.id);
        // Synchroniser avec le store Electron
        if (window.electron && window.electron.invoke) {
            try {
                await window.electron.invoke('saveRondeData', ronde);
            } catch (e) {
                console.warn('Synchronisation Electron échouée:', e);
            }
        }
        const rondesVerif = JSON.parse(localStorage.getItem('rondes') || '[]');
        console.log('Vérification après sauvegarde:', rondesVerif.length, 'rondes en mémoire');
    } catch (error) {
        console.error('Erreur lors de la sauvegarde de la ronde:', error);
        alert('Une erreur est survenue lors de la sauvegarde de la ronde.');
    }
}

// Fonction pour restaurer une ronde depuis la corbeille
async function restaurerRonde(rondeId) {
    try {
        // Récupérer les éléments de la corbeille
        let elementsSupprimesRondes = JSON.parse(localStorage.getItem('elementsSupprimesRondes') || '[]');
        // Trouver la ronde à restaurer
        const rondeIndex = elementsSupprimesRondes.findIndex(r => r.id === rondeId);
        if (rondeIndex === -1) return;
        const ronde = elementsSupprimesRondes[rondeIndex];
        delete ronde.dateSuppression;
        // Ajouter la ronde à la liste principale
        let rondes = JSON.parse(localStorage.getItem('rondes') || '[]');
        rondes.push(ronde);
        localStorage.setItem('rondes', JSON.stringify(rondes));
        // Synchroniser avec Electron
        if (window.electron && window.electron.invoke) {
            try {
                await window.electron.invoke('saveRondeData', ronde);
            } catch (e) {
                console.warn('Synchronisation Electron échouée:', e);
            }
        }
        // Supprimer de la corbeille
        elementsSupprimesRondes.splice(rondeIndex, 1);
        localStorage.setItem('elementsSupprimesRondes', JSON.stringify(elementsSupprimesRondes));
        // Rafraîchir l'affichage de la corbeille
        afficherCorbeille();
        // Rafraîchir la liste principale si visible
        if (document.getElementById('rondesList')) {
            afficherRondes(rondes);
            updateStats(rondes);
        }
        console.log('Ronde restaurée avec succès:', rondeId);
        // Mettre à jour le badge de la corbeille
        updateTrashBadge();
    } catch (error) {
        console.error('Erreur lors de la restauration de la ronde:', error);
        alert('Une erreur est survenue lors de la restauration de la ronde.');
    }
}

// Fonction pour afficher la corbeille
function afficherCorbeille() {
    const trashList = document.getElementById('trashList');
    const emptyTrashMessage = document.getElementById('emptyTrashMessage');
    
    // Réinitialiser la sélection
    selectedTrashItems = [];
    document.getElementById('selectAllTrashBtn').innerHTML = '<i class="fas fa-check-square"></i> Sélectionner';
    document.getElementById('restoreSelectedBtn').style.display = 'none';
    document.getElementById('deleteSelectedTrashBtn').style.display = 'none';
    
    // Réinitialiser les compteurs
    const selectedTrashCount = document.getElementById('selectedTrashCount');
    const selectedTrashDeleteCount = document.getElementById('selectedTrashDeleteCount');
    if (selectedTrashCount) selectedTrashCount.textContent = '0';
    if (selectedTrashDeleteCount) selectedTrashDeleteCount.textContent = '0';
    
    try {
        const elementsSupprimesRondes = JSON.parse(localStorage.getItem('elementsSupprimesRondes') || '[]');

        if (elementsSupprimesRondes.length === 0) {
            trashList.style.display = 'none';
            emptyTrashMessage.style.display = 'block';
            return;
        }

        trashList.style.display = 'flex';
        emptyTrashMessage.style.display = 'none';

        // Trier par date de suppression (plus récent en premier)
        elementsSupprimesRondes.sort((a, b) => new Date(b.dateSuppression) - new Date(a.dateSuppression));

        let html = '';
        elementsSupprimesRondes.forEach(ronde => {
            const dateSupp = formatDateTime(ronde.dateSuppression);
            const dateRonde = formatDate(ronde.dateDebut);

            const progression = ronde.progression || 0;
            const statut = progression === 100 ? 'terminee' : ronde.statut;
            const statutLabel = statut === 'terminee' ? 'Terminée' : 'En cours';
            const statutClass = statut === 'terminee' ? 'status-complete' : 'status-ongoing';

            // Utiliser le nom stocké ou générer un nom par défaut
            const nomRonde = ronde.nomRonde || `Ronde du ${dateRonde}`;

            html += `
                <div class="ronde-deleted" data-ronde-id="${ronde.id}">
                    <div class="checkbox-container">
                        <input type="checkbox" class="trash-item-checkbox" onchange="handleTrashCheckboxChange(event, '${ronde.id}', '${nomRonde}')">
                    </div>
                    <div class="ronde-info">
                        <div class="ronde-date">Supprimé le ${dateSupp}</div>
                        <div class="ronde-title">${nomRonde}</div>
                        <div class="ronde-status ${statutClass}">${statutLabel}</div>
                        <div class="ronde-progress">
                            <div class="progress-bar">
                                <div class="progress-fill" style="width: ${progression}% !important;"></div>
                            </div>
                            <span class="progress-text">${progression}%</span>
                        </div>
                    </div>
                    <div class="ronde-actions">
                        <button class="restore-btn" onclick="restaurerRonde('${ronde.id}')">
                            <i class="fas fa-undo"></i> Restaurer
                        </button>
                        <button class="delete-permanently-btn" onclick="supprimerDefinitivementRonde('${ronde.id}')">
                            <i class="fas fa-trash"></i> Supprimer
                        </button>
                    </div>
                </div>
            `;
        });

        trashList.innerHTML = html;
    } catch (error) {
        console.error('Erreur lors de l\'affichage de la corbeille:', error);
        trashList.innerHTML = '<p class="error-message">Une erreur est survenue lors du chargement de la corbeille.</p>';
    }
}

// Fonction pour gérer le changement d'état des cases à cocher dans la corbeille
function handleTrashCheckboxChange(event, rondeId, rondeTitle) {
    const isChecked = event.target.checked;
    const trashItem = event.target.closest('.ronde-deleted');
    
    if (isChecked) {
        // Sélectionner
        trashItem.classList.add('selected');
        selectedTrashItems.push({ id: rondeId, title: rondeTitle });
    } else {
        // Désélectionner
        trashItem.classList.remove('selected');
        selectedTrashItems = selectedTrashItems.filter(r => r.id !== rondeId);
    }
    
    // Mettre à jour le texte du bouton "Tout sélectionner"
    updateTrashSelectionUI();
}

// Fonction pour mettre à jour l'interface de sélection de la corbeille
function updateTrashSelectionUI() {
    const trashItems = document.querySelectorAll('.ronde-deleted');
    const selectAllTrashBtn = document.getElementById('selectAllTrashBtn');
    const restoreSelectedBtn = document.getElementById('restoreSelectedBtn');
    const deleteSelectedTrashBtn = document.getElementById('deleteSelectedTrashBtn');
    const selectedTrashCount = document.getElementById('selectedTrashCount');
    const selectedTrashDeleteCount = document.getElementById('selectedTrashDeleteCount');
    
    // Mettre à jour le compteur
    if (selectedTrashCount) selectedTrashCount.textContent = selectedTrashItems.length;
    if (selectedTrashDeleteCount) selectedTrashDeleteCount.textContent = selectedTrashItems.length;
    
    // Mettre à jour le texte du bouton "Tout sélectionner"
    if (selectedTrashItems.length === trashItems.length && trashItems.length > 0) {
        selectAllTrashBtn.innerHTML = '<i class="fas fa-square"></i> Désélectionner';
    } else {
        selectAllTrashBtn.innerHTML = '<i class="fas fa-check-square"></i> Sélectionner';
    }
    
    // Afficher ou masquer les boutons d'action
    restoreSelectedBtn.style.display = selectedTrashItems.length > 0 ? 'inline-flex' : 'none';
    deleteSelectedTrashBtn.style.display = selectedTrashItems.length > 0 ? 'inline-flex' : 'none';
}

// Fonction pour tout sélectionner dans la corbeille
function selectAllTrashItems() {
    const trashItems = document.querySelectorAll('.ronde-deleted');
    const checkboxes = document.querySelectorAll('.trash-item-checkbox');
    
    // Vérifier si tous les éléments sont déjà sélectionnés
    const allSelected = selectedTrashItems.length === trashItems.length && trashItems.length > 0;
    
    // Désélectionner tout si tous les éléments sont déjà sélectionnés
    if (allSelected) {
        selectedTrashItems = [];
        trashItems.forEach(item => {
            item.classList.remove('selected');
        });
        checkboxes.forEach(checkbox => {
            checkbox.checked = false;
        });
        document.getElementById('selectAllTrashBtn').innerHTML = '<i class="fas fa-check-square"></i> Sélectionner';
    } else {
        // Sélectionner tous les éléments
        selectedTrashItems = [];
        trashItems.forEach(item => {
            const rondeId = item.getAttribute('data-ronde-id');
            const rondeTitle = item.querySelector('.ronde-title').textContent;
            selectedTrashItems.push({ id: rondeId, title: rondeTitle });
            item.classList.add('selected');
        });
        checkboxes.forEach(checkbox => {
            checkbox.checked = true;
        });
        document.getElementById('selectAllTrashBtn').innerHTML = '<i class="fas fa-square"></i> Désélectionner';
    }
    
    // Mettre à jour l'interface
    updateTrashSelectionUI();
}

// Fonction pour mettre à jour le badge de la corbeille
function updateTrashBadge() {
    const trashBtn = document.getElementById('openTrashBtn');
    if (!trashBtn) return;
    
    const elementsSupprimesRondes = JSON.parse(localStorage.getItem('elementsSupprimesRondes') || '[]');
    if (elementsSupprimesRondes.length > 0) {
        trashBtn.classList.add('has-items');
    } else {
        trashBtn.classList.remove('has-items');
    }
}

// Fonction pour supprimer définitivement une ronde
async function supprimerRonde(identifiant, rondeId) {
    // Confirmation avant suppression définitive
    const confirmation = confirm(`⚠️ ATTENTION : Suppression définitive\n\nVoulez-vous vraiment supprimer définitivement la ronde "${identifiant}" ?\n\nCette action est IRRÉVERSIBLE et supprimera toutes les données associées.`);
    if (!confirmation) {
        return;
    }
    
    try {
        console.log(`🗑️ [SUPPRESSION DÉFINITIVE] Début de la suppression de la ronde: ${identifiant} (ID: ${rondeId})`);
        
        // Supprimer définitivement de la base de données
        if (window.electron && window.electron.invoke) {
            try {
                const result = await window.electron.invoke('delete-ronde-definitivement', rondeId);
                if (result && result.success) {
                    console.log('✅ [SUPPRESSION] Suppression définitive réussie dans la base de données');
                } else {
                    console.error('❌ [SUPPRESSION] Erreur lors de la suppression en base:', result?.error);
                    alert(`Erreur lors de la suppression définitive: ${result?.error || 'Erreur inconnue'}`);
                    return;
                }
            } catch (error) {
                console.error('❌ [SUPPRESSION] Erreur IPC:', error);
                alert('Erreur de communication avec la base de données. Veuillez réessayer.');
                return;
            }
        } else {
            console.warn('⚠️ [SUPPRESSION] IPC non disponible, suppression locale uniquement');
        }
        
        // Supprimer de la liste locale
        let rondes = JSON.parse(localStorage.getItem('rondes') || '[]');
        rondes = rondes.filter(r => r.id !== rondeId && r.id_lisible !== identifiant);
        localStorage.setItem('rondes', JSON.stringify(rondes));
        
        // Rafraîchir l'affichage
        await chargerHistoriqueRondes();
        
        console.log('✅ [SUPPRESSION] Ronde supprimée définitivement avec succès');
        
    } catch (error) {
        console.error('❌ [SUPPRESSION] Erreur lors de la suppression définitive:', error);
        alert('Erreur lors de la suppression définitive de la ronde. Veuillez réessayer.');
    }
}

// Fonction pour supprimer définitivement une ronde
async function supprimerDefinitivementRonde(rondeId) {
    if (!confirm('Voulez-vous vraiment supprimer définitivement cette ronde ? Cette action est irréversible.')) {
        return;
    }
    
    try {
        console.log(`🗑️ [SUPPRESSION] Début de la suppression définitive de la ronde: ${rondeId}`);
        
        // Appel IPC pour supprimer définitivement de la base de données
        let suppressionReussie = false;
        
        if (window.electron && window.electron.invoke) {
            console.log('🔌 [SUPPRESSION] Appel IPC pour suppression définitive...');
            const result = await window.electron.invoke('delete-ronde-definitivement', rondeId);
            
            if (result && result.success) {
                suppressionReussie = true;
                console.log('✅ [SUPPRESSION] Suppression réussie dans la base de données:', result.message);
            } else {
                console.error('❌ [SUPPRESSION] Erreur lors de la suppression dans la base de données:', result?.error);
                alert(`Erreur lors de la suppression définitive: ${result?.error || 'Erreur inconnue'}`);
                return;
            }
        } else {
            console.warn('⚠️ [SUPPRESSION] IPC non disponible, suppression locale uniquement');
            // Fallback vers l'ancienne méthode
            if (window.electron && window.electron.invoke) {
                try {
                    await window.electron.invoke('saveRondeData', { id: rondeId, deleted: true });
                    suppressionReussie = true;
                } catch (e) {
                    console.warn('Synchronisation Electron échouée:', e);
                }
            }
        }
        
        // Supprimer de la corbeille locale
        let elementsSupprimesRondes = JSON.parse(localStorage.getItem('elementsSupprimesRondes') || '[]');
        elementsSupprimesRondes = elementsSupprimesRondes.filter(r => r.id !== rondeId);
        localStorage.setItem('elementsSupprimesRondes', JSON.stringify(elementsSupprimesRondes));
        
        // Supprimer définitivement toutes les vérifications associées à cette ronde
        supprimerVerificationsRonde(rondeId);
        
        // Rafraîchir l'affichage de la corbeille
        afficherCorbeille();
        
        // Mettre à jour le badge de la corbeille
        updateTrashBadge();
        
        if (suppressionReussie) {
            console.log('✅ [SUPPRESSION] Ronde supprimée définitivement avec succès:', rondeId);
            alert('Ronde supprimée définitivement avec succès');
        } else {
            console.warn('⚠️ [SUPPRESSION] Suppression locale uniquement (pas de synchronisation avec la base)');
        }
        
    } catch (error) {
        console.error('❌ [SUPPRESSION] Erreur lors de la suppression définitive de la ronde:', error);
        alert(`Erreur lors de la suppression définitive: ${error.message}`);
    }
}

// Fonction pour tout sélectionner dans l'historique
function selectAllRondes() {
    const rondeItems = document.querySelectorAll('.ronde-item');
    const selectAllBtn = document.getElementById('selectAllBtn');
    const deleteSelectedBtn = document.getElementById('deleteSelectedBtn');
    
    // Vérifier si toutes les rondes sont déjà sélectionnées
    const allSelected = selectedRondes.length === rondeItems.length;
    
    // Désélectionner tout si tous les éléments sont déjà sélectionnés
    if (allSelected) {
        selectedRondes = [];
        rondeItems.forEach(item => {
            item.classList.remove('selected');
        });
        selectAllBtn.innerHTML = '<i class="fas fa-check-square"></i> Tout sélectionner';
        deleteSelectedBtn.style.display = 'none';
    } else {
        // Sélectionner toutes les rondes
        selectedRondes = [];
        rondeItems.forEach(item => {
            const rondeId = item.getAttribute('data-ronde-id');
            const rondeTitle = item.querySelector('.ronde-title').textContent;
            selectedRondes.push({ id: rondeId, title: rondeTitle });
            item.classList.add('selected');
        });
        selectAllBtn.innerHTML = '<i class="fas fa-square"></i> Tout désélectionner';
        deleteSelectedBtn.style.display = 'inline-flex';
    }
    
    console.log('Rondes sélectionnées:', selectedRondes);
}

// Fonction pour supprimer les rondes sélectionnées
function deleteSelectedRondes() {
    const selectedIds = Array.from(selectedRondes);
    if (selectedIds.length === 0) return;
    
    deleteCount.textContent = selectedIds.length;
    popupConfirmDelete.classList.add('active');
}

// Fonction pour confirmer la suppression multiple
async function confirmDeleteSelected() {
    const selectedIds = Array.from(selectedRondes);
    let successCount = 0;
    let errorCount = 0;
    
    try {
        for (const id of selectedIds) {
            try {
                const result = await supprimerRonde(id, `Ronde ${id}`, true); // true pour éviter la confirmation individuelle
                if (result) {
                    successCount++;
                } else {
                    errorCount++;
                }
            } catch (error) {
                console.error(`Erreur lors de la suppression de la ronde ${id}:`, error);
                errorCount++;
            }
        }
        
        // Afficher le résultat
        if (errorCount === 0) {
            alert(`${successCount} ronde(s) supprimée(s) avec succès`);
        } else {
            alert(`${successCount} ronde(s) supprimée(s), ${errorCount} erreur(s)`);
        }
        
        // Réinitialiser la sélection et recharger
        selectedRondes.clear();
        updateSelection();
        chargerHistoriqueRondes();
        
    } catch (error) {
        console.error('Erreur lors de la suppression multiple:', error);
        alert('Une erreur est survenue lors de la suppression');
    }
    
    popupConfirmDelete.classList.remove('active');
}



// Fonction pour gérer la sélection dans la corbeille
function toggleTrashItemSelection(event, rondeId) {
    // Ignorer si le clic provient d'un bouton d'action
    if (event.target.closest('.restore-btn') || event.target.closest('.delete-permanently-btn')) {
        return;
    }
    
    const trashItem = event.currentTarget;
    const rondeTitle = trashItem.querySelector('.ronde-title').textContent;
    const isSelected = trashItem.classList.contains('selected');
    const selectAllTrashBtn = document.getElementById('selectAllTrashBtn');
    const restoreSelectedBtn = document.getElementById('restoreSelectedBtn');
    const deleteSelectedTrashBtn = document.getElementById('deleteSelectedTrashBtn');
    
    if (isSelected) {
        // Désélectionner
        trashItem.classList.remove('selected');
        selectedTrashItems = selectedTrashItems.filter(r => r.id !== rondeId);
    } else {
        // Sélectionner
        trashItem.classList.add('selected');
        selectedTrashItems.push({ id: rondeId, title: rondeTitle });
    }
    
    // Mettre à jour le texte du bouton "Tout sélectionner"
    const trashItems = document.querySelectorAll('.ronde-deleted');
    if (selectedTrashItems.length === trashItems.length) {
        selectAllTrashBtn.innerHTML = '<i class="fas fa-square"></i> Désélectionner';
    } else {
        selectAllTrashBtn.innerHTML = '<i class="fas fa-check-square"></i> Sélectionner';
    }
    
    // Afficher ou masquer les boutons d'action
    restoreSelectedBtn.style.display = selectedTrashItems.length > 0 ? 'inline-flex' : 'none';
    deleteSelectedTrashBtn.style.display = selectedTrashItems.length > 0 ? 'inline-flex' : 'none';
    
    console.log('Éléments corbeille sélectionnés:', selectedTrashItems);
}

// Fonction pour restaurer les éléments sélectionnés
function restoreSelectedItems() {
    if (selectedTrashItems.length === 0) return;
    
    if (!confirm(`Voulez-vous vraiment restaurer ${selectedTrashItems.length} élément(s) de la corbeille ?`)) {
        return;
    }
    
    try {
        // Récupérer les rondes et les éléments de la corbeille
        let rondes = JSON.parse(localStorage.getItem('rondes') || '[]');
        let elementsSupprimesRondes = JSON.parse(localStorage.getItem('elementsSupprimesRondes') || '[]');
        
        // Traiter chaque élément sélectionné
        selectedTrashItems.forEach(selected => {
            const { id } = selected;
            
            // Trouver l'élément à restaurer
            const itemIndex = elementsSupprimesRondes.findIndex(r => r.id === id);
            if (itemIndex === -1) return;
            
            // Récupérer l'élément
            const item = elementsSupprimesRondes[itemIndex];
            delete item.dateSuppression;
            
            // Ajouter à la liste principale
            rondes.push(item);
            
            // Supprimer de la corbeille
            elementsSupprimesRondes.splice(itemIndex, 1);
        });
        
        // Mettre à jour le localStorage
        localStorage.setItem('rondes', JSON.stringify(rondes));
        localStorage.setItem('elementsSupprimesRondes', JSON.stringify(elementsSupprimesRondes));
        
        // Réinitialiser la sélection
        selectedTrashItems = [];
        
        // Rafraîchir l'affichage
        afficherCorbeille();
        
        // Rafraîchir la liste principale si visible
        if (document.getElementById('rondesList')) {
            afficherRondes(rondes);
            updateStats(rondes);
        }
        
        // Mettre à jour le badge de la corbeille
        updateTrashBadge();
        
        console.log(`${selectedTrashItems.length} éléments restaurés avec succès`);
    } catch (error) {
        console.error('Erreur lors de la restauration des éléments sélectionnés:', error);
        alert('Une erreur est survenue lors de la restauration des éléments.');
    }
}

// Fonction pour supprimer définitivement les éléments sélectionnés
async function deleteSelectedTrashItems() {
    if (selectedTrashItems.length === 0) return;
    
    if (!confirm(`Voulez-vous vraiment supprimer définitivement ${selectedTrashItems.length} élément(s) ? Cette action est irréversible.`)) {
        return;
    }
    
    try {
        console.log(`🗑️ [SUPPRESSION MULTIPLE] Début de la suppression de ${selectedTrashItems.length} éléments`);
        
        // Récupérer les éléments de la corbeille
        let elementsSupprimesRondes = JSON.parse(localStorage.getItem('elementsSupprimesRondes') || '[]');
        let suppressionReussie = true;
        let erreurs = [];
        
        // Traiter chaque élément sélectionné
        for (const selected of selectedTrashItems) {
            const { id } = selected;
            
            try {
                // Appel IPC pour supprimer définitivement de la base de données
                if (window.electron && window.electron.invoke) {
                    console.log(`🔌 [SUPPRESSION MULTIPLE] Suppression de la ronde: ${id}`);
                    const result = await window.electron.invoke('delete-ronde-definitivement', id);
                    
                    if (!result || !result.success) {
                        console.error(`❌ [SUPPRESSION MULTIPLE] Erreur pour la ronde ${id}:`, result?.error);
                        erreurs.push(`Ronde ${id}: ${result?.error || 'Erreur inconnue'}`);
                        suppressionReussie = false;
                        continue;
                    }
                    
                    console.log(`✅ [SUPPRESSION MULTIPLE] Ronde ${id} supprimée avec succès`);
                } else {
                    console.warn(`⚠️ [SUPPRESSION MULTIPLE] IPC non disponible pour la ronde ${id}`);
                    // Fallback vers l'ancienne méthode
                    if (window.require) {
                        try {
                            const { ipcRenderer } = window.require('electron');
                            await ipcRenderer.invoke('saveRondeData', { id: id, deleted: true });
                        } catch (e) {
                            console.warn(`Synchronisation Electron échouée pour la ronde ${id}:`, e);
                            suppressionReussie = false;
                        }
                    }
                }
                
                // Supprimer les vérifications associées
                supprimerVerificationsRonde(id);
                
                // Filtrer pour supprimer l'élément de la corbeille locale
                elementsSupprimesRondes = elementsSupprimesRondes.filter(r => r.id !== id);
                
            } catch (error) {
                console.error(`❌ [SUPPRESSION MULTIPLE] Erreur lors de la suppression de la ronde ${id}:`, error);
                erreurs.push(`Ronde ${id}: ${error.message}`);
                suppressionReussie = false;
            }
        }
        
        // Mettre à jour le localStorage
        localStorage.setItem('elementsSupprimesRondes', JSON.stringify(elementsSupprimesRondes));
        
        // Réinitialiser la sélection
        selectedTrashItems = [];
        
        // Rafraîchir l'affichage
        afficherCorbeille();
        
        // Mettre à jour le badge de la corbeille
        updateTrashBadge();
        
        // Afficher le résultat
        if (suppressionReussie) {
            console.log(`✅ [SUPPRESSION MULTIPLE] Tous les éléments supprimés avec succès`);
            alert('Tous les éléments ont été supprimés définitivement avec succès');
        } else {
            console.warn(`⚠️ [SUPPRESSION MULTIPLE] Suppression partielle avec erreurs:`, erreurs);
            alert(`Suppression terminée avec des erreurs:\n${erreurs.join('\n')}`);
        }
        
    } catch (error) {
        console.error('❌ [SUPPRESSION MULTIPLE] Erreur lors de la suppression définitive des éléments:', error);
        alert(`Erreur lors de la suppression des éléments: ${error.message}`);
    }
}

// Fonction pour vider complètement la corbeille
async function emptyTrash() {
    const elementsSupprimesRondes = JSON.parse(localStorage.getItem('elementsSupprimesRondes') || '[]');
    
    if (elementsSupprimesRondes.length === 0) {
        alert('La corbeille est déjà vide.');
        return;
    }
    
    if (!confirm('Voulez-vous vraiment vider la corbeille ? Cette action supprimera définitivement tous les éléments qu\'elle contient.')) {
        return;
    }
    
    try {
        console.log(`🗑️ [VIDAGE CORBEILLE] Début du vidage de ${elementsSupprimesRondes.length} éléments`);
        
        let suppressionReussie = true;
        let erreurs = [];
        
        // Supprimer chaque ronde de la base de données
        for (const ronde of elementsSupprimesRondes) {
            try {
                // Appel IPC pour supprimer définitivement de la base de données
                if (window.electron && window.electron.invoke) {
                    console.log(`🔌 [VIDAGE CORBEILLE] Suppression de la ronde: ${ronde.id}`);
                    const result = await window.electron.invoke('delete-ronde-definitivement', ronde.id);
                    
                    if (!result || !result.success) {
                        console.error(`❌ [VIDAGE CORBEILLE] Erreur pour la ronde ${ronde.id}:`, result?.error);
                        erreurs.push(`Ronde ${ronde.id}: ${result?.error || 'Erreur inconnue'}`);
                        suppressionReussie = false;
                        continue;
                    }
                    
                    console.log(`✅ [VIDAGE CORBEILLE] Ronde ${ronde.id} supprimée avec succès`);
                } else {
                    console.warn(`⚠️ [VIDAGE CORBEILLE] IPC non disponible pour la ronde ${ronde.id}`);
                    // Fallback vers l'ancienne méthode
                    if (window.require) {
                        try {
                            const { ipcRenderer } = window.require('electron');
                            await ipcRenderer.invoke('saveRondeData', { id: ronde.id, deleted: true });
                        } catch (e) {
                            console.warn(`Synchronisation Electron échouée pour la ronde ${ronde.id}:`, e);
                            suppressionReussie = false;
                        }
                    }
                }
                
                // Supprimer les vérifications associées
                supprimerVerificationsRonde(ronde.id);
                
            } catch (error) {
                console.error(`❌ [VIDAGE CORBEILLE] Erreur lors de la suppression de la ronde ${ronde.id}:`, error);
                erreurs.push(`Ronde ${ronde.id}: ${error.message}`);
                suppressionReussie = false;
            }
        }
        
        // Vider la corbeille locale
        localStorage.setItem('elementsSupprimesRondes', '[]');
        
        // Réinitialiser la sélection
        selectedTrashItems = [];
        
        // Rafraîchir l'affichage
        afficherCorbeille();
        
        // Mettre à jour le badge de la corbeille
        updateTrashBadge();
        
        // Afficher le résultat
        if (suppressionReussie) {
            console.log(`✅ [VIDAGE CORBEILLE] Corbeille vidée avec succès`);
            alert('La corbeille a été vidée avec succès');
        } else {
            console.warn(`⚠️ [VIDAGE CORBEILLE] Vidage partiel avec erreurs:`, erreurs);
            alert(`Vidage terminé avec des erreurs:\n${erreurs.join('\n')}`);
        }
        
    } catch (error) {
        console.error('❌ [VIDAGE CORBEILLE] Erreur lors du vidage de la corbeille:', error);
        alert(`Erreur lors du vidage de la corbeille: ${error.message}`);
    }
}

// Ajouter des écouteurs d'événements pour les fonctionnalités de sélection
document.addEventListener('DOMContentLoaded', () => {
    // Écouteurs pour l'historique
    const selectAllBtn = document.getElementById('selectAllBtn');
    const deleteSelectedBtn = document.getElementById('deleteSelectedBtn');
    
    if (selectAllBtn) {
        selectAllBtn.addEventListener('click', selectAllRondes);
    }
    
    if (deleteSelectedBtn) {
        deleteSelectedBtn.addEventListener('click', deleteSelectedRondes);
    }
    
    // Écouteurs pour la corbeille
    const selectAllTrashBtn = document.getElementById('selectAllTrashBtn');
    const restoreSelectedBtn = document.getElementById('restoreSelectedBtn');
    const deleteSelectedTrashBtn = document.getElementById('deleteSelectedTrashBtn');
    const emptyTrashBtn = document.getElementById('emptyTrashBtn');
    
    if (selectAllTrashBtn) {
        selectAllTrashBtn.addEventListener('click', selectAllTrashItems);
    }
    
    if (restoreSelectedBtn) {
        restoreSelectedBtn.addEventListener('click', restoreSelectedItems);
    }
    
    if (deleteSelectedTrashBtn) {
        deleteSelectedTrashBtn.addEventListener('click', deleteSelectedTrashItems);
    }
    
    if (emptyTrashBtn) {
        emptyTrashBtn.addEventListener('click', emptyTrash);
    }
});

// Exposer les fonctions au niveau global
window.toggleTrashItemSelection = toggleTrashItemSelection;

// Fonctions pour gérer le modal de la corbeille
function openTrashModal() {
    const modal = document.getElementById('trashModal');
    modal.style.display = 'block';
    // Ajouter la classe pour l'animation après un court délai
    setTimeout(() => {
        modal.classList.add('show');
    }, 10);
    afficherCorbeille();
}

function closeTrashModal() {
    const modal = document.getElementById('trashModal');
    modal.classList.remove('show');
    // Attendre la fin de l'animation avant de cacher le modal
    setTimeout(() => {
        modal.style.display = 'none';
    }, 300);
}

// Ajouter les écouteurs d'événements pour la corbeille
document.addEventListener('DOMContentLoaded', () => {
    const openTrashButton = document.getElementById('openTrashBtn');
    if (openTrashButton) {
        openTrashButton.addEventListener('click', openTrashModal);
    }
    
    // Fermer le modal quand on clique en dehors
    window.addEventListener('click', (event) => {
        const modal = document.getElementById('trashModal');
        if (event.target === modal) {
            closeTrashModal();
        }
    });
});

// Exposer les fonctions nécessaires
window.supprimerRonde = supprimerRonde;
window.restaurerRonde = restaurerRonde;
window.supprimerDefinitivementRonde = supprimerDefinitivementRonde;
window.openTrashModal = openTrashModal;
window.closeTrashModal = closeTrashModal;
window.handleTrashCheckboxChange = handleTrashCheckboxChange;

// Fonction pour réinitialiser tous les filtres
function resetAllFiltersAction() {
    try {
        console.log('🔄 [RESET] Réinitialisation de tous les filtres...');
        
        // Réinitialiser la recherche
        const searchInput = document.getElementById('searchInput');
        if (searchInput) {
            searchInput.value = '';
        }
        
        // Réinitialiser les filtres de statut et type
        const filterStatut = document.getElementById('filterStatut');
        if (filterStatut) {
            filterStatut.value = 'all';
        }
        
        const filterType = document.getElementById('filterType');
        if (filterType) {
            filterType.value = 'all';
        }
        
        // Réinitialiser les filtres de date
        const dateStartElement = document.getElementById('dateStart');
        if (dateStartElement) {
            dateStartElement.value = '';
        }
        
        const dateEndElement = document.getElementById('dateEnd');
        if (dateEndElement) {
            dateEndElement.value = '';
        }
        
        // Réinitialiser les variables globales
        dateStart = null;
        dateEnd = null;
        
        // Réinitialiser le tri
        currentSortColumn = null;
        currentSortDirection = 'asc';
        
        // Masquer les filtres avancés
        const advancedFilters = document.getElementById('advancedFilters');
        if (advancedFilters) {
            advancedFilters.style.display = 'none';
        }
        
        // Réinitialiser les options de date
        const dateOptions = document.querySelectorAll('.date-option');
        dateOptions.forEach(option => {
            option.classList.remove('active');
        });
        
        // Afficher toutes les rondes après réinitialisation
        console.log('🔄 [RESET] Affichage de toutes les rondes après réinitialisation...');
        filtrerRondes();
        
        console.log('✅ [RESET] Tous les filtres ont été réinitialisés');
    } catch (error) {
        console.error('❌ [RESET] Erreur lors de la réinitialisation des filtres:', error);
    }
}

// Initialisation au chargement de la page
document.addEventListener('DOMContentLoaded', function() {
    console.log('🚀 [HISTORIQUE] Initialisation de la page historique...');
    chargerHistoriqueRondes();
    
    // Configuration des événements avec délai pour s'assurer que le DOM est chargé
    setTimeout(() => {
        initEventListeners();
    }, 100);
});

// Rafraîchir automatiquement quand la page redevient visible
document.addEventListener('visibilitychange', function() {
    if (!document.hidden) {
        console.log('🔄 [HISTORIQUE] Page redevient visible - rechargement des données');
        chargerHistoriqueRondes();
    }
});

// Rafraîchir aussi quand on revient sur la page (pour les navigateurs qui ne supportent pas visibilitychange)
window.addEventListener('focus', function() {
    console.log('🔄 [HISTORIQUE] Fenêtre redevient active - rechargement des données');
    chargerHistoriqueRondes();
});

// Le bouton "Actualiser" a été supprimé de l'interface

// Fonction d'événements simplifiée - plus de filtres
function initEventListeners() {
    console.log('🔧 [HISTORIQUE] Configuration simplifiée - plus de filtres');
    // Plus d'écouteurs d'événements - affichage simple sans filtrage
}

// Plus de fonctions de filtrage - affichage simple

// ===== FONCTIONS DE PAGINATION =====

// Fonction pour afficher les rondes avec pagination
function afficherRondesPaginees() {
    try {
        // Si aucune ronde filtrée, afficher le message d'état vide
        if (filteredRondes.length === 0) {
            console.log('📭 [PAGINATION] Aucune ronde à afficher');
            afficherRondes([]); // Afficher la liste vide pour déclencher l'état vide
            return;
        }
        
        // Calculer les indices de début et fin pour la page courante
        const startIndex = (currentPage - 1) * pageSize;
        const endIndex = startIndex + pageSize;
        
        // Extraire les rondes pour la page courante
        const rondesPage = filteredRondes.slice(startIndex, endIndex);
        
        console.log(`📋 [PAGINATION] Affichage de la page ${currentPage}: ${rondesPage.length} rondes`);
        
        // Afficher les rondes
        afficherRondes(rondesPage);
        
        // Mettre à jour la pagination
        updatePagination();
        
        // Afficher/masquer la pagination
        const paginationElement = document.getElementById('pagination');
        if (filteredRondes.length > pageSize) {
            paginationElement.style.display = 'flex';
        } else {
            paginationElement.style.display = 'none';
        }
        
    } catch (error) {
        console.error('❌ [PAGINATION] Erreur lors de l\'affichage des rondes paginées:', error);
    }
}

// Fonction pour mettre à jour l'affichage de la pagination
function updatePagination() {
    try {
        totalPages = Math.ceil(filteredRondes.length / pageSize);
        
        // Mettre à jour les informations de pagination
        const totalItems = filteredRondes.length;
        const resultatText = totalItems > 1 ? 'résultats' : 'résultat';
        
        document.getElementById('paginationInfo').textContent = 
            `Page ${currentPage} sur ${totalPages} (${totalItems} ${resultatText})`;
        
        // Mettre à jour le numéro de page actuel
        document.getElementById('current-page').textContent = currentPage;
        
        // Mettre à jour les boutons de navigation
        document.getElementById('prev-page').disabled = currentPage === 1;
        document.getElementById('next-page').disabled = currentPage === totalPages || filteredRondes.length === 0;
        
    } catch (error) {
        console.error('Erreur lors de la mise à jour de la pagination:', error);
    }
}

// Fonction pour aller à une page spécifique
function goToPage(pageNum) {
    if (pageNum >= 1 && pageNum <= totalPages && pageNum !== currentPage) {
        currentPage = pageNum;
        afficherRondesPaginees();
    }
}

// Fonction pour aller à la page précédente
function goToPrevPage() {
    goToPage(currentPage - 1);
}

// Fonction pour aller à la page suivante
function goToNextPage() {
    goToPage(currentPage + 1);
}

// Fonction pour changer la taille de page (supprimée car pas utilisée dans le nouveau design)
function changePageSize(newSize) {
    pageSize = parseInt(newSize);
    currentPage = 1; // Retourner à la première page
    afficherRondesPaginees();
}

// Fonction pour réinitialiser la pagination lors du filtrage
function resetPagination() {
    currentPage = 1;
    // Afficher les rondes paginées
    afficherRondesPaginees();
}

// Ajouter les écouteurs d'événements pour la pagination
function ajouterEcouteursPagination() {
    try {
        // Écouteur pour le bouton précédent
        const prevBtn = document.getElementById('prev-page');
        if (prevBtn) {
            prevBtn.addEventListener('click', goToPrevPage);
        }
        
        // Écouteur pour le bouton suivant
        const nextBtn = document.getElementById('next-page');
        if (nextBtn) {
            nextBtn.addEventListener('click', goToNextPage);
        }
        
        console.log('✅ Écouteurs de pagination ajoutés avec succès');
    } catch (error) {
        console.error('❌ Erreur lors de l\'ajout des écouteurs de pagination:', error);
    }
}

// ===== FONCTIONS DE TRI =====

// Ajouter les écouteurs d'événements pour le tri
function ajouterEcouteursTri() {
    try {
        const sortableHeaders = document.querySelectorAll('.sortable');
        
        sortableHeaders.forEach(header => {
            header.addEventListener('click', function() {
                const sortColumn = this.getAttribute('data-sort');
                trierRondes(sortColumn);
            });
        });
        
        console.log('✅ Écouteurs de tri ajoutés avec succès');
    } catch (error) {
        console.error('❌ Erreur lors de l\'ajout des écouteurs de tri:', error);
    }
}

// Fonction pour trier les rondes
function trierRondes(column) {
    try {
        console.log(`🔄 [TRI] Tri par colonne: ${column}`);
        
        // Déterminer la direction de tri
        if (currentSortColumn === column) {
            // Même colonne : inverser la direction
            currentSortDirection = currentSortDirection === 'asc' ? 'desc' : 'asc';
        } else {
            // Nouvelle colonne : commencer par ascendant
            currentSortColumn = column;
            currentSortDirection = 'asc';
        }
        
        console.log(`🔄 [TRI] Direction: ${currentSortDirection}`);
        
        // Trier les rondes filtrées
        filteredRondes.sort((a, b) => {
            let valueA, valueB;
            
            switch (column) {
                case 'type':
                    valueA = (a.type_nom || a.type || a.typeNom || '').toLowerCase();
                    valueB = (b.type_nom || b.type || b.typeNom || '').toLowerCase();
                    break;
                    
                case 'id':
                    valueA = (a.id_lisible || a.id || '').toLowerCase();
                    valueB = (b.id_lisible || b.id || '').toLowerCase();
                    break;
                    
                case 'date':
                    valueA = new Date(a.dateModification || a.dateDebut || a.date_debut);
                    valueB = new Date(b.dateModification || b.dateDebut || b.date_debut);
                    break;
                    
                case 'progression':
                    valueA = parseInt(a.progression || 0);
                    valueB = parseInt(b.progression || 0);
                    break;
                    
                case 'statut':
                    // Trier par statut de validation (validé en premier, puis terminé non validé, puis en cours)
                    const getStatutValue = (ronde) => {
                        if (ronde.progression === 100) {
                            // PostgreSQL peut retourner des booléens sous différentes formes
                            const isValidated = ronde.rapport_valide === true || 
                                              ronde.rapport_valide === 'true' || 
                                              ronde.rapport_valide === 't' || 
                                              ronde.rapport_valide === 1;
                            return isValidated ? 2 : 1; // 2 = validé, 1 = terminé non validé
                        }
                        return 0; // 0 = en cours
                    };
                    valueA = getStatutValue(a);
                    valueB = getStatutValue(b);
                    break;
                    
                default:
                    return 0;
            }
            
            // Comparaison selon le type de données
            let comparison = 0;
            
            if (column === 'date') {
                comparison = valueA - valueB;
            } else if (column === 'progression') {
                comparison = valueA - valueB;
            } else {
                // Pour les chaînes de caractères
                if (valueA < valueB) comparison = -1;
                else if (valueA > valueB) comparison = 1;
            }
            
            // Appliquer la direction de tri
            return currentSortDirection === 'asc' ? comparison : -comparison;
        });
        
        // Mettre à jour les icônes de tri
        mettreAJourIconesTri();
        
        // Réinitialiser la pagination et afficher les résultats
        resetPagination();
        
        console.log(`✅ [TRI] Tri terminé - ${filteredRondes.length} rondes triées`);
        
    } catch (error) {
        console.error('❌ [TRI] Erreur lors du tri des rondes:', error);
    }
}

// Mettre à jour les icônes de tri
function mettreAJourIconesTri() {
    try {
        const sortableHeaders = document.querySelectorAll('.sortable');
        
        sortableHeaders.forEach(header => {
            const sortIcon = header.querySelector('.sort-icon');
            const column = header.getAttribute('data-sort');
            
            if (sortIcon) {
                // Réinitialiser toutes les icônes
                sortIcon.className = 'fas fa-sort sort-icon';
                
                // Mettre à jour l'icône de la colonne active
                if (column === currentSortColumn) {
                    if (currentSortDirection === 'asc') {
                        sortIcon.className = 'fas fa-sort-up sort-icon sort-active';
                    } else {
                        sortIcon.className = 'fas fa-sort-down sort-icon sort-active';
                    }
                }
            }
        });
        
    } catch (error) {
        console.error('❌ Erreur lors de la mise à jour des icônes de tri:', error);
    }
}

// Fonction pour ouvrir le rapport HTML
function ouvrirRapportHTML(rondeId) {
    // Sauvegarder l'ID de la ronde dans le localStorage
    localStorage.setItem('rondeActuelleId', rondeId);
    // Rediriger vers la page de synthèse HTML avec l'ID en paramètre
    window.location.href = `rapport_ronde.html?rondeId=${encodeURIComponent(rondeId)}`;
}

// Fonction pour afficher les rondes (version nettoyée sans suppression)
function afficherRondes(rondes) {
    const rondesListElement = document.getElementById('rondesList');
    const emptyStateElement = document.getElementById('emptyState');
    
    if (!rondes || rondes.length === 0) {
        rondesListElement.style.display = 'none';
        emptyStateElement.style.display = 'block';
        // Vider le contenu du tableau pour éviter l'affichage des anciennes données
        rondesListElement.innerHTML = '';
        return;
    }
    
    rondesListElement.style.display = 'block';
    emptyStateElement.style.display = 'none';
    
    let rondesHTML = `
        <table class="rondes-table">
            <thead>
                <tr>
                    <th>Type de ronde</th>
                    <th class="sortable" data-sort="id">
                        ID
                        <i class="fas fa-sort sort-icon"></i>
                    </th>
                    <th class="sortable" data-sort="date">
                        Date
                        <i class="fas fa-sort sort-icon"></i>
                    </th>
                    <th class="sortable" data-sort="progression">
                        Progression
                        <i class="fas fa-sort sort-icon"></i>
                    </th>
                    <th class="sortable" data-sort="statut">
                        Statut
                        <i class="fas fa-sort sort-icon"></i>
                    </th>
                    <th>Actions</th>
                </tr>
            </thead>
            <tbody>
    `;
    
    // Préserver l'ordre initial des rondes pour la numérotation
    rondes.forEach((ronde, index) => {
        // Utiliser l'ID lisible de la base de données ou générer un identifiant
        const identifiant = ronde.id_lisible || ronde.id || `Ronde #${index + 1}`;
        
        // Stocker le nom de la ronde pour pouvoir le récupérer lors de la suppression
        ronde.nomAffiche = identifiant;
        
        // Afficher la date de DÉBUT en priorité (évite les écarts de timezone de date_modification)
        const dateAffichee = ronde.date_debut 
            ? formatDateTime(ronde.date_debut)
            : (ronde.date_modification ? formatDateTime(ronde.date_modification) : formatDateTime(new Date()));
            
        // DEBUG SPÉCIAL POUR A-0026
        if (identifiant === 'A-0026') {
            console.log('🔍 [DEBUG A-0026] Dates disponibles:');
            console.log('  - ronde.date_modification:', ronde.date_modification);
            console.log('  - ronde.date_debut:', ronde.date_debut);
            console.log('  - formatDateTime(date_modification):', ronde.date_modification ? formatDateTime(ronde.date_modification) : 'non disponible');
            console.log('  - formatDateTime(date_debut):', ronde.date_debut ? formatDateTime(ronde.date_debut) : 'non disponible');
            console.log('  - dateDerniereModif finale:', dateDerniereModif);
        }
            
        const progression = ronde.progression || 0;
        
        // Debug pour vérifier la progression
        console.log(`🔍 [DEBUG] Ronde ${identifiant}: progression = ${progression}%`);
        
        // Utiliser le statut de la base de données
        let statut = ronde.statut || 'en_cours';
        
        // Normaliser les statuts
        if (statut === 'en_cours' || statut === 'en-cours') {
            statut = 'en-cours';
        } else if (statut === 'terminee' || statut === 'terminée' || statut === 'completed') {
            statut = 'terminee';
        }
        
        // Vérifier si la ronde est terminée basée sur la progression
        if (progression === 100 && statut !== 'terminee') {
            statut = 'terminee';
        }
        
        // Ajouter le type de ronde si disponible
        const typeInfo = ronde.type_nom ? ronde.type_nom : 'Type inconnu';
        
        // DÉTERMINER LE STATUT DE VALIDATION
        let statutValidation = '';
        
        // Debug pour voir la valeur de rapport_valide
        console.log(`🔍 [DEBUG] Ronde ${ronde.id_lisible}: rapport_valide =`, ronde.rapport_valide, `(type: ${typeof ronde.rapport_valide})`);
        
        if (progression === 100) {
            // Vérifier si la ronde est validée avec le champ rapport_valide de la base de données
            // PostgreSQL peut retourner des booléens sous différentes formes
            const isValidated = ronde.rapport_valide === true || 
                              ronde.rapport_valide === 'true' || 
                              ronde.rapport_valide === 't' || 
                              ronde.rapport_valide === 1;
            
            if (isValidated) {
                console.log(`✅ [DEBUG] Ronde ${ronde.id_lisible} est VALIDÉE`);
                statutValidation = '<span style="color: #27ae60; font-weight: bold;">✅ Validé</span>';
            } else {
                console.log(`⚠️ [DEBUG] Ronde ${ronde.id_lisible} est NON VALIDÉE`);
                statutValidation = '<span style="color: #f39c12; font-weight: bold;">⚠️ Terminé (non validé)</span>';
            }
        } else {
            statutValidation = '<span style="color: #3498db; font-weight: bold;">🔄 En cours</span>';
        }
        
        // Extraire l'heure de la date affichée
        const heure = dateAffichee.split(' ')[1] || '';
        
        rondesHTML += `
            <tr>
                <td>
                    <div class="ronde-type-info">
                        <div class="ronde-type-details">
                            <p class="ronde-type-name">${typeInfo}</p>
                        </div>
                    </div>
                </td>
                <td class="ronde-id-cell">${identifiant}</td>
                <td class="ronde-date-cell">${dateAffichee}</td>
                <td>
                    <div class="progress-container">
                        <div class="progress-bar" data-complete="${progression === 100 ? 'true' : 'false'}">
                            <div class="progress-fill" style="width: ${Number(progression) || 0}%"></div>
                        </div>
                        <span class="progress-text">${progression}%</span>
                    </div>
                </td>
                <td>
                    <div class="ronde-status">${statutValidation}</div>
                </td>
                <td>
                    <div class="ronde-actions">
                        ${statut === 'terminee' 
                            ? `<button onclick="actionRonde('synthese', '${identifiant}')" class="btn-action btn-view" title="Voir le rapport" data-ronde-id="${identifiant}">
                                <i class="fas fa-eye"></i>
                               </button>`
                            : `<button onclick="console.log('🔍 [DEBUG CLICK] Reprendre cliqué pour:', '${identifiant}'); actionRonde('reprendre', '${identifiant}')" class="btn-action btn-resume" title="Reprendre" data-ronde-id="${identifiant}">
                                <i class="fas fa-play"></i>
                               </button>`
                        }
                        <button onclick="supprimerRonde('${identifiant}', '${ronde.id}')" class="btn-action btn-delete" title="Supprimer la ronde" data-ronde-id="${identifiant}">
                            <i class="fas fa-trash"></i>
                        </button>
                        <!-- DEBUG: identifiant = "${identifiant}", ronde.id = "${ronde.id}", ronde.id_lisible = "${ronde.id_lisible}" -->
                    </div>
                </td>
            </tr>
        `;
    });
    
    rondesHTML += `
            </tbody>
        </table>
    `;
    
    rondesListElement.innerHTML = rondesHTML;
    
    // Ajouter les écouteurs d'événements pour le tri
    ajouterEcouteursTri();
    
    // Mettre à jour les icônes de tri
    mettreAJourIconesTri();
    
    // Ajouter les écouteurs d'événements pour la pagination
    ajouterEcouteursPagination();
}

// Rafraîchissement automatique quand la page devient visible
window.addEventListener('focus', () => {
    console.log('Page historique devenue visible, rafraîchissement automatique...');
    chargerHistoriqueRondes();
});

// Rafraîchissement automatique quand on revient sur la page (visibilitychange)
document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
        console.log('Page historique visible, rafraîchissement automatique...');
        chargerHistoriqueRondes();
    }
});

// Fonction de debounce pour la recherche (COPIÉE DE RAPPORTS.JS)
function debounce(func, wait) {
    let timeout;
    return function executedFunction(...args) {
        const later = () => {
            clearTimeout(timeout);
            func(...args);
        };
        clearTimeout(timeout);
        timeout = setTimeout(later, wait);
    };
}

// Fonction de filtrage des rondes (AMÉLIORÉE POUR RECHERCHER DANS TOUTES LES DONNÉES)
function filtrerRondes() {
    const searchTerm = document.getElementById('searchInput').value.toLowerCase();
    
    // Si pas de terme de recherche, afficher toutes les rondes
    if (!searchTerm) {
        filteredRondes = [...allRondes];
    } else {
        filteredRondes = allRondes.filter(ronde => {
            // Recherche dans tous les champs de la ronde
            const matchesSearch = 
                ((ronde.id_lisible || ronde.id || '').toString().toLowerCase().includes(searchTerm)) ||
                ((ronde.type_nom || ronde.type || '').toString().toLowerCase().includes(searchTerm)) ||
                ((ronde.operateur || '').toString().toLowerCase().includes(searchTerm)) ||
                ((ronde.commentaire || '').toString().toLowerCase().includes(searchTerm)) ||
                ((ronde.statut || '').toString().toLowerCase().includes(searchTerm)) ||
                ((ronde.utilisateur || '').toString().toLowerCase().includes(searchTerm)) ||
                ((ronde.site || '').toString().toLowerCase().includes(searchTerm));
            
            return matchesSearch;
        });
    }
    
    console.log(`🔍 [RECHERCHE] Terme: "${searchTerm}", Résultats: ${filteredRondes.length}/${allRondes.length}`);
    console.log(`🔍 [RECHERCHE] filteredRondes:`, filteredRondes.map(r => r.id_lisible || r.id));
    
    // Réinitialiser la pagination
    currentPage = 1;
    
    // Afficher les résultats paginés
    afficherRondesPaginees();
    updateStats(filteredRondes);
}

// Fonction pour initialiser la recherche
function initializeSearch() {
    const searchInput = document.getElementById('searchInput');
    const clearButton = document.getElementById('clearSearch');
    
    if (searchInput) {
        // Recherche en temps réel avec debounce comme dans rapports.js
        searchInput.addEventListener('input', debounce(filtrerRondes, 300));
        
        // Recherche sur Entrée
        searchInput.addEventListener('keypress', function(e) {
            if (e.key === 'Enter') {
                const searchTerm = this.value.trim();
                filtrerRondes();
            }
        });
    }
    
    if (clearButton) {
        clearButton.addEventListener('click', function() {
            if (searchInput) {
                searchInput.value = '';
                filtrerRondes();
                searchInput.focus();
            }
        });
    }
}

// Rafraîchissement automatique périodique (toutes les 30 secondes si la page est visible)
setInterval(() => {
    if (!document.hidden) {
        console.log('Rafraîchissement automatique périodique...');
        chargerHistoriqueRondes();
    }
}, 30000);


