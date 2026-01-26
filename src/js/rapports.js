// Contexte sandbox: pas de require direct. Utiliser uniquement des canaux IPC.
// Fournir des utilitaires minimalistes pour manipuler chemins côté renderer.
const path = { join: (...parts) => parts.join('/').replace(/\\/g,'/') };
// Accès disque supprimé ici; on déléguera lecture via IPC dédié si nécessaire.
// Pour l'instant on laisse un stub; le listing/lecture directe sera migré ensuite.
const fs = { existsSync: () => false, readdirSync: () => [], readFileSync: () => '{}' };

// Import d'ipcRenderer pour les appels IPC (shim comme dans verification.js)
const invoke = (ch, ...args) => 
    window.electron && window.electron.invoke
    ? window.electron.invoke(ch, ...args)
    : Promise.reject(new Error('API IPC indisponible'));

const ipcRenderer = { invoke: (...a) => invoke(...a), send: ()=>{} };
if (typeof window !== 'undefined' && !window.ipcRenderer) window.ipcRenderer = ipcRenderer;

// Variables globales pour le filtrage et la recherche
let allRapports = [];
let filteredRapports = [];
let selectedTrashItems = [];

// Variables pour la corbeille
let elementsSupprimesRapports = [];

// Variables globales pour la pagination et le filtrage
let currentPage = 1;
let pageSize = 10;
let totalPages = 1;

// Variables globales pour le tri
let currentSortColumn = 'date'; // Par défaut, trier par date
let currentSortDirection = 'asc'; // 'asc' ou 'desc' - plus ancien en haut par défaut

// Charger les rapports au chargement de la page
document.addEventListener('DOMContentLoaded', () => {
    console.log('📋 [RAPPORTS] Chargement de la page rapports...');
    chargerRapports();
    initEventListeners();
    
    // Appliquer le tri par défaut après le chargement
    setTimeout(() => {
        if (filteredRapports.length > 0) {
            console.log('📋 [RAPPORTS] Application du tri par défaut (date croissante - plus ancien en haut)...');
            currentSortColumn = 'date';
            currentSortDirection = 'asc';
            trierRapports(currentSortColumn);
            afficherRapportsPaginees();
            mettreAJourIconesTri();
        }
    }, 100);
});

// Fonction utilitaire pour obtenir une date ISO locale (YYYY-MM-DDTHH:MM:SS)
function getLocalISOString() {
    const d = new Date();
    d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
    return d.toISOString().slice(0, 19); // "YYYY-MM-DDTHH:MM:SS"
}

// Filtrer les rapports pour masquer ceux supprimés logiquement (deleted_at présent)
function filtrerRapportsNonSupprimes(rapports) {
    return rapports.filter(r => !r.deleted_at && !(r.contenu && (r.contenu.deleted_at || r.contenu.supprime)));
}
// Filtrer les rapports supprimés logiquement (pour la corbeille)
function filtrerRapportsSupprimes(rapports) {
    return rapports.filter(r => r.deleted_at || (r.contenu && (r.contenu.deleted_at || r.contenu.supprime)));
}

// Charger les rapports depuis le dossier exports_json
async function chargerRapports() {
    try {
        console.log('📋 [RAPPORTS] Chargement des rapports depuis exports_json...');
        
        // Récupérer l'utilisateur connecté
        const user = JSON.parse(localStorage.getItem('user') || '{}');
    const userId = user.id || user.userId;
    const role = (user.role || '').toLowerCase();
    const isAdmin = role === 'admin';
        const userEmail = user.email;
        
        if (!userId && !userEmail) {
            console.error('📋 [RAPPORTS] Aucun utilisateur connecté trouvé');
            afficherRapports([]);
            return;
        }
        
        console.log(`📋 [RAPPORTS] Utilisateur connecté: ${userEmail || userId}`);

        // 1. Récupérer la liste des IDs valides depuis la BDD (IPC)
        let idsValid = null;
        try {
            const resIds = await window.electron.invoke('get-rondes-valides-rapports', { userId, isAdmin });
            if (resIds && resIds.success) {
                idsValid = resIds.ids;
                console.log('[RAPPORTS] IDs valides récupérés:', idsValid);
            } else {
                console.warn('[RAPPORTS] Impossible de récupérer les IDs valides:', resIds?.error);
            }
        } catch (e) {
            console.warn('[RAPPORTS] Erreur IPC get-rondes-valides-rapports:', e);
        }
        if (!Array.isArray(idsValid) || idsValid.length === 0) {
            console.warn('[RAPPORTS] Aucun ID valide trouvé depuis la BDD, aucun rapport ne sera affiché.');
            afficherRapports([]);
            return;
        }
        
        console.log('[RAPPORTS] IDs valides récupérés depuis la BDD:', idsValid);
        
        // ✅ CORRECTION : Récupérer statusMap AVANT la lecture des fichiers
        // Synchroniser les statuts de suppression logique avec la BDD
        let statusMap = {};
        try {
            const resStatus = await window.electron.invoke('get-rapports-status');
            if (resStatus && resStatus.success) statusMap = resStatus.status;
        } catch (e) {
            console.warn('[RAPPORTS] Erreur IPC get-rapports-status:', e);
        }
        
            // === Lecture sécurisée via IPC (list-rapports-json / read-rapport-json) ===
            let fichiers = [];
            try {
                const resList = await window.electron.invoke('list-rapports-json');
                if (resList && resList.success) {
                    fichiers = resList.files.map(f => f.name);
                    console.log(`[RAPPORTS] ${fichiers.length} fichiers JSON trouvés via IPC.`);
                    if (resList.debug) {
                        console.log('[RAPPORTS][DEBUG] exports_json dir:', resList.debug);
                    }
                } else {
                    console.warn('[RAPPORTS] Impossible d\'obtenir la liste des rapports JSON:', resList?.error);
                }
            } catch (e) {
                console.warn('[RAPPORTS] Erreur IPC list-rapports-json:', e);
            }

            // Fallback BDD si aucun fichier JSON disponible
            if (fichiers.length === 0) {
                console.log('[RAPPORTS] Aucun fichier JSON trouvé, fallback récupération directe BDD...');
                try {
                    const resDb = await window.electron.invoke('get-rapports-from-db', { userId, isAdmin });
                    if (resDb && resDb.success) {
                        const rapportsDb = resDb.rapports.filter(r => {
                            const inIds = idsValid.includes(r.id);
                            if (!inIds) console.log('[RAPPORTS][DEBUG] Rapport DB ignoré (hors idsValid):', r.id);
                            if (r.deleted_at) console.log('[RAPPORTS][DEBUG] Rapport DB ignoré (deleted_at):', r.id);
                            return inIds && !r.deleted_at;
                        });
                        console.log('[RAPPORTS][DEBUG] Après filtrage idsValid + non supprimé:', rapportsDb.length);
                        if (rapportsDb.length === 0) {
                            console.warn('[RAPPORTS] Aucun rapport ne passe le filtre idsValid; désactivation temporaire du filtre pour diagnostic.');
                            rapportsDb.push(...resDb.rapports.filter(r => !r.deleted_at));
                        }
                        allRapports = rapportsDb;
                        filteredRapports = filtrerRapportsNonSupprimes(allRapports);
                        elementsSupprimesRapports = filtrerRapportsSupprimes(allRapports).map(r => ({...r, dateSuppression: r.deleted_at}));
                        afficherRapports(filteredRapports);
                        updateStats(filteredRapports);
                        populerFiltres(filteredRapports);
                        console.log(`[RAPPORTS][FALLBACK] ${filteredRapports.length} rapports affichés depuis la BDD (sans fichiers JSON)`);
                        // Tentative de résolution des noms de types si placeholder Type#...
                        try {
                            const resTypes = await window.electron.invoke('get-ronde-types-map');
                            console.log('[RAPPORTS][TYPES] Résolution types - résultat:', resTypes);
                            if (resTypes && resTypes.success && resTypes.types && Object.keys(resTypes.types).length) {
                                console.log('[RAPPORTS][TYPES] Map des types disponible:', resTypes.types);
                                allRapports.forEach(r => {
                                    console.log('[RAPPORTS][TYPES] Rapport avant résolution:', { id: r.id, type: r.type, contenu: r.contenu });
                                    if (r.contenu && r.contenu.type_de_ronde_id) {
                                        const name = resTypes.types[r.contenu.type_de_ronde_id];
                                        if (name) {
                                            console.log(`[RAPPORTS][TYPES] Résolution type ${r.contenu.type_de_ronde_id}: "${r.type}" -> "${name}"`);
                                            r.type = name;
                                        }
                                    }
                                });
                                afficherRapports(filteredRapports);
                                populerFiltres(filteredRapports);
                                console.log('[RAPPORTS][TYPES] Affichage mis à jour avec types résolus');
                            } else {
                                console.warn('[RAPPORTS][TYPES] Aucun type disponible dans la réponse');
                            }
                        } catch (e) {
                            console.warn('[RAPPORTS][TYPES] Impossible de résoudre les noms de types:', e.message);
                        }
                        return; // stop further file parsing path
                    } else {
                        console.warn('[RAPPORTS][FALLBACK] Echec récupération DB:', resDb?.error);
                    }
                } catch (errDb) {
                    console.warn('[RAPPORTS][FALLBACK] Erreur DB:', errDb);
                }
            }

            const rapports = [];
            // Chargement parallèle contrôlé (limite simple) pour performance
            for (const fichier of fichiers) {
                try {
                    const readRes = await window.electron.invoke('read-rapport-json', fichier);
                    if (!readRes || !readRes.success) {
                        console.warn(`[RAPPORTS] Lecture échouée pour ${fichier}:`, readRes?.error);
                        continue;
                    }
                    const rapport = JSON.parse(readRes.content);
                    // Vérifier si la ronde est terminée/validée
                    const isTerminee = verifierRondeTerminee(rapport);
                    // Vérifier si le rapport appartient à l'utilisateur connecté
                    const appartientAUtilisateur = isAdmin ? true : verifierAppartenanceUtilisateur(rapport, userId, userEmail);
                    // Extraire l'ID court (A-XXXX) depuis le nom du fichier ou les données
                    const idCourt = extraireIdCourt(rapport, fichier);
                    console.log(`[RAPPORTS] Fichier ${fichier}: ID=${idCourt}, Terminée=${isTerminee}, Utilisateur=${appartientAUtilisateur}, Dans liste valide=${idsValid.includes(idCourt)}`);
                    if (!(isTerminee && appartientAUtilisateur && idsValid.includes(idCourt))) {
                        continue; // Filtre rapide
                    }
                    const isSupprime = statusMap[idCourt] && statusMap[idCourt].deleted_at;
                    if (isSupprime) {
                        console.log(`[RAPPORTS] Rapport ${idCourt} ignoré (supprimé logiquement)`);
                        continue;
                    }
                    const typeRonde = extraireTypeRonde(rapport);
                    const rapportInfo = {
                        id: idCourt,
                        type: typeRonde,
                        date: rapport.date_fin || rapport.dateFin || rapport.dateTerminaison || rapport.dateDebut || rapport.date || new Date().toISOString(),
                        utilisateur: rapport.utilisateur || rapport.user || userEmail || 'Utilisateur inconnu',
                        statut: 'termine',
                        progression: rapport.progression || 100,
                        fichier: fichier,
                        chemin: fichier, // plus de chemin absolu côté renderer
                        contenu: rapport
                    };
                    rapports.push(rapportInfo);
                } catch (error) {
                    console.error(`📋 [RAPPORTS] Erreur traitement fichier ${fichier}:`, error);
                }
            }
        
        // Injecter le statut deleted_at dans chaque rapport (par id lisible)
        for (const rapport of rapports) {
            if (statusMap[rapport.id]) {
                rapport.deleted_at = statusMap[rapport.id].deleted_at;
            } else {
                rapport.deleted_at = null;
            }
        }

        // Trier par date (plus récent en premier) - sera remplacé par le tri dynamique
        // rapports.sort((a, b) => new Date(b.date) - new Date(a.date));

        // Ne garder que le rapport le plus récent pour chaque ID lisible
        const rapportsMap = new Map();
        for (const rapport of rapports) {
            if (!rapportsMap.has(rapport.id) || new Date(rapport.date) > new Date(rapportsMap.get(rapport.id).date)) {
                rapportsMap.set(rapport.id, rapport);
            }
        }
                const rapportsUniques = Array.from(rapportsMap.values());
        console.log(`[RAPPORTS] 📊 RÉSULTAT FINAL: ${rapportsUniques.length} rapports uniques trouvés`);
        console.log(`[RAPPORTS] 📊 Rapports uniques:`, rapportsUniques.map(r => r.id));
        
        // Séparer rapports actifs et supprimés
        allRapports = rapportsUniques;
        filteredRapports = filtrerRapportsNonSupprimes(rapportsUniques);
        elementsSupprimesRapports = filtrerRapportsSupprimes(rapportsUniques).map(r => ({...r, dateSuppression: r.deleted_at || (r.contenu && (r.contenu.deleted_at || r.contenu.supprime)) || new Date().toISOString()}));

        // Appliquer le tri par défaut (date, desc)
        trierRapports(currentSortColumn);
        afficherRapportsPaginees();
        updateStats(filteredRapports);
        chargerOptionsFiltres(filteredRapports);
        
    } catch (error) {
        console.error('📋 [RAPPORTS] Erreur lors du chargement des rapports:', error);
        afficherRapports([]);
    }
}

// Fonction pour vérifier si une ronde est terminée/validée
function verifierRondeTerminee(rapport) {
    // Vérifier le statut explicite
    if (rapport.statut === 'terminee' || rapport.statut === 'termine' || rapport.statut === 'completed') {
        return true;
    }
    
    // Vérifier la progression (100% = terminée)
    if (rapport.progression === 100 || rapport.progression === '100') {
        return true;
    }
    
    // Vérifier si la ronde a une date de fin
    if (rapport.dateFin || rapport.dateTerminaison) {
        return true;
    }
    
    // Vérifier si toutes les étapes sont complétées
    if (rapport.etapes && Array.isArray(rapport.etapes)) {
        const toutesEtapesTerminees = rapport.etapes.every(etape => 
            etape.statut === 'terminee' || etape.complete === true
        );
        if (toutesEtapesTerminees) {
            return true;
        }
    }
    
    // Vérifier les vérifications complétées
    if (rapport.verifications && Array.isArray(rapport.verifications)) {
        const toutesVerifsTerminees = rapport.verifications.every(verif => 
            verif.statut === 'terminee' || verif.complete === true
        );
        if (toutesVerifsTerminees) {
            return true;
        }
    }
    
    // Vérifier si le rapport contient des données de fin de ronde
    if (rapport.rapportFinal || rapport.rapportTermine || rapport.finalise) {
        return true;
    }
    
    // Par défaut, considérer comme non terminée
    return false;
}

// Fonction pour vérifier si un rapport appartient à l'utilisateur connecté
function verifierAppartenanceUtilisateur(rapport, userId, userEmail) {
    // Vérifier par ID utilisateur
    if (userId) {
        if (rapport.userId === userId || rapport.utilisateurId === userId || rapport.user_id === userId) {
            return true;
        }
    }
    
    // Vérifier par email utilisateur
    if (userEmail) {
        if (rapport.userEmail === userEmail || rapport.email === userEmail || rapport.utilisateur === userEmail) {
            return true;
        }
    }
    
    // Vérifier dans l'objet utilisateur
    if (rapport.utilisateur && typeof rapport.utilisateur === 'object') {
        if (rapport.utilisateur.id === userId || rapport.utilisateur.email === userEmail) {
            return true;
        }
    }
    
    // Vérifier dans l'objet user
    if (rapport.user && typeof rapport.user === 'object') {
        if (rapport.user.id === userId || rapport.user.email === userEmail) {
            return true;
        }
    }
    
    // Si aucun utilisateur n'est spécifié dans le rapport, on peut considérer qu'il appartient à l'utilisateur connecté
    // (pour les anciens rapports qui n'ont pas cette information)
    if (!rapport.userId && !rapport.utilisateurId && !rapport.userEmail && !rapport.email) {
        console.log('📋 [RAPPORTS] Rapport sans utilisateur spécifié, attribué à l\'utilisateur connecté');
        return true;
    }
    
    return false;
}

// Fonction pour extraire l'ID court (A-XXXX) depuis le nom du fichier ou les données
function extraireIdCourt(rapport, fichier) {
    // D'abord, vérifier si l'ID court est déjà dans les données
    if (rapport.ronde_id) {
        return rapport.ronde_id;
    }
    
    if (rapport.idCourt) {
        return rapport.idCourt;
    }
    
    // Vérifier si l'ID est dans le format ronde_A-XXXX_timestamp
    if (rapport.id && rapport.id.includes('ronde_A-')) {
        const match = rapport.id.match(/ronde_(A-\d+)_/);
        if (match && match[1]) {
            return match[1];
        }
    }
    
    // Extraire depuis le nom du fichier (format: ronde_A-XXXX_timestamp.json)
    if (fichier && fichier.includes('ronde_A-')) {
        const match = fichier.match(/ronde_(A-\d+)_/);
        if (match && match[1]) {
            return match[1];
        }
    }
    
    // Fallback : retourner l'ID complet si on ne peut pas extraire l'ID court
    return rapport.id || rapport.rondeId || fichier.replace('.json', '');
}

// Fonction pour extraire le type de ronde depuis les données
function extraireTypeRonde(rapport) {
    // Chercher dans les champs spécifiques du format JSON
    if (rapport.type_ronde && rapport.type_ronde !== 'Type inconnu') {
        return rapport.type_ronde;
    }
    
    // Chercher dans différents champs possibles (fallback)
    const champsPossibles = [
        'typeRonde',
        'type',
        'nomTypeRonde',
        'typeRondeNom',
        'categorie',
        'nomCategorie',
        'titre',
        'nom'
    ];
    
    for (const champ of champsPossibles) {
        if (rapport[champ] && rapport[champ] !== 'Type inconnu') {
            return rapport[champ];
        }
    }
    
    // Chercher dans les objets imbriqués
    if (rapport.configuration && rapport.configuration.typeRonde) {
        return rapport.configuration.typeRonde;
    }
    
    if (rapport.metadata && rapport.metadata.typeRonde) {
        return rapport.metadata.typeRonde;
    }
    
    // Si on ne trouve rien, essayer d'extraire depuis l'ID
    if (rapport.id && rapport.id.includes('ronde_')) {
        // Essayer de deviner le type depuis l'ID ou d'autres indices
        return 'Ronde standard'; // Valeur par défaut plus descriptive
    }
    
    return 'Type inconnu';
}

// Initialiser les écouteurs d'événements
function initEventListeners() {
    // Recherche
    document.getElementById('searchInput').addEventListener('input', debounce(filtrerRapports, 300));
    
    // Filtres
    document.getElementById('generalFilterBtn').addEventListener('click', toggleGeneralFilters);
    document.getElementById('resetAllFilters').addEventListener('click', resetAllFilters);
    
    // Filtres avancés
    document.getElementById('filterType').addEventListener('change', filtrerRapports);
    document.getElementById('filterUser').addEventListener('change', filtrerRapports);
    document.getElementById('dateStart').addEventListener('change', filtrerRapports);
    document.getElementById('dateEnd').addEventListener('change', filtrerRapports);
    
    // Pagination
    document.getElementById('prevPage')?.addEventListener('click', goToPrevPage);
    document.getElementById('nextPage')?.addEventListener('click', goToNextPage);
    
    // Tri des colonnes
    ajouterEcouteursTri();
    
}

// Ajouter les écouteurs pour le tri des colonnes
function ajouterEcouteursTri() {
    const headers = document.querySelectorAll('.rapports-table th[data-sort]');
    
    headers.forEach(header => {
        header.addEventListener('click', () => {
            const column = header.dataset.sort;
            
            if (currentSortColumn === column) {
                // Inverser la direction si on clique sur la même colonne
                currentSortDirection = currentSortDirection === 'asc' ? 'desc' : 'asc';
            } else {
                // Nouvelle colonne, commencer par asc pour la date (plus ancien en haut), asc pour les autres
                currentSortDirection = column === 'date' ? 'asc' : 'asc';
            }
            
            currentSortColumn = column;
            trierRapports(column);
            afficherRapportsPaginees();
        });
    });
}

// Fonction de debounce pour la recherche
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

// Filtrer les rapports
function filtrerRapports() {
    const searchTerm = document.getElementById('searchInput').value.toLowerCase();
    const typeFilter = document.getElementById('filterType').value;
    const userFilter = document.getElementById('filterUser').value;
    const dateStart = document.getElementById('dateStart').value;
    const dateEnd = document.getElementById('dateEnd').value;

    filteredRapports = allRapports.filter(rapport => {
        // Filtre de recherche
        const matchesSearch = 
            ((rapport.id || '').toString().toLowerCase().includes(searchTerm)) ||
            ((rapport.type || '').toString().toLowerCase().includes(searchTerm)) ||
            ((rapport.utilisateur || '').toString().toLowerCase().includes(searchTerm));
        
        // Filtre par type
        const matchesType = typeFilter === 'all' || (rapport.type || '').toString() === typeFilter;
        
        // Filtre par utilisateur
        const matchesUser = userFilter === 'all' || (rapport.utilisateur || '').toString() === userFilter;

        // Filtre par date
        let matchesDate = true;
        if (dateStart || dateEnd) {
            const rapportDate = new Date(rapport.date);
            const startDate = dateStart ? new Date(dateStart) : null;
            const endDate = dateEnd ? new Date(dateEnd) : null;
            
            if (startDate && rapportDate < startDate) matchesDate = false;
            if (endDate && rapportDate > endDate) matchesDate = false;
        }
        
        return matchesSearch && matchesType && matchesUser && matchesDate;
    });
    
    // Appliquer le tri
    if (currentSortColumn) {
        trierRapports(currentSortColumn);
    }
    
    // Réinitialiser la pagination
    currentPage = 1;
    
    // Afficher les résultats paginés
    afficherRapportsPaginees();
    updateStats(filteredRapports);
}

// Trier les rapports
function trierRapports(column) {
    // Ne pas changer currentSortColumn ici, il est géré par les écouteurs d'événements
    
    filteredRapports.sort((a, b) => {
        let comparison = 0;
        
        switch (column) {
            case 'type':
                comparison = ((a.type || '').toString()).localeCompare((b.type || '').toString());
                break;
            case 'id':
                comparison = ((a.id || '').toString()).localeCompare((b.id || '').toString());
                    break;
            case 'date':
                // Tri par date_fin + heure_fin pour avoir l'ordre chronologique correct
                const dateA = parseDateFr(a.date) || new Date(a.date);
                const dateB = parseDateFr(b.date) || new Date(b.date);
                
                // Vérifier que les dates sont valides
                if (isNaN(dateA.getTime()) || isNaN(dateB.getTime())) {
                    comparison = 0;
                } else {
                    // Utiliser la date complète (date_fin + heure_fin) pour le tri
                    comparison = dateA - dateB;
                }
                break;
            case 'utilisateur':
                comparison = ((a.utilisateur || '').toString()).localeCompare((b.utilisateur || '').toString());
                    break;
            default:
                comparison = 0;
        }
        
        return currentSortDirection === 'asc' ? comparison : -comparison;
    });
    
    // Mettre à jour les icônes de tri
    mettreAJourIconesTri();
}

// Mettre à jour les icônes de tri
function mettreAJourIconesTri() {
    const headers = document.querySelectorAll('.rapports-table th[data-sort]');
    
    headers.forEach(header => {
        const column = header.dataset.sort;
        const icon = header.querySelector('.sort-icon');
        
        if (icon) {
            if (currentSortColumn === column) {
                icon.innerHTML = currentSortDirection === 'asc' ? ' ↑' : ' ↓';
                header.classList.add('sorted');
            } else {
                icon.innerHTML = ' ↕';
                header.classList.remove('sorted');
            }
        }
    });
    
    // Debug : afficher l'état du tri
    console.log(`[TRI] Colonne active: ${currentSortColumn}, Direction: ${currentSortDirection}`);
}

// Afficher les rapports paginés
function afficherRapportsPaginees() {
    const startIndex = (currentPage - 1) * pageSize;
    const endIndex = startIndex + pageSize;
    const rapportsPage = filteredRapports.slice(startIndex, endIndex);
    
    afficherRapports(rapportsPage);
    updatePagination();
}

// Mettre à jour la pagination
function updatePagination() {
    totalPages = Math.ceil(filteredRapports.length / pageSize);
    
    const paginationInfo = document.getElementById('paginationInfo');
    const currentPageSpan = document.getElementById('currentPage');
    const prevBtn = document.getElementById('prevPage');
    const nextBtn = document.getElementById('nextPage');
    
    if (paginationInfo) {
        paginationInfo.textContent = `Page ${currentPage} sur ${totalPages} (${filteredRapports.length} résultats)`;
    }
    
    if (currentPageSpan) {
        currentPageSpan.textContent = currentPage;
    }
    
    if (prevBtn) {
        prevBtn.disabled = currentPage <= 1;
    }
    
    if (nextBtn) {
        nextBtn.disabled = currentPage >= totalPages;
    }
    
    // Afficher/masquer la pagination
    const pagination = document.getElementById('pagination');
    if (pagination) {
        pagination.style.display = totalPages > 1 ? 'flex' : 'none';
    }
}

// Aller à une page spécifique
function goToPage(pageNum) {
    if (pageNum >= 1 && pageNum <= totalPages) {
        currentPage = pageNum;
        afficherRapportsPaginees();
    }
}

// Page précédente
function goToPrevPage() {
    if (currentPage > 1) {
        goToPage(currentPage - 1);
    }
}

// Page suivante
function goToNextPage() {
    if (currentPage < totalPages) {
        goToPage(currentPage + 1);
    }
}

// Afficher les rapports
function afficherRapports(rapports) {
    const rapportsList = document.getElementById('rapportsList');
    const emptyState = document.getElementById('emptyState');

    if (rapports.length === 0) {
        rapportsList.innerHTML = '';
        emptyState.style.display = 'block';
        return;
    }

    emptyState.style.display = 'none';

    rapportsList.innerHTML = rapports.map(rapport => {
        // Pour afficher la même heure que le PDF, utiliser heure de fin si disponible
        let dateToUse = rapport.date;
        
        // PRIORITÉ 1: Si heureFin existe dans le contenu, l'utiliser en priorité
        if (rapport.contenu && rapport.contenu.heureFin) {
            const dateFinRaw = rapport.contenu.date_fin || rapport.contenu.dateFin || rapport.date;
            // Parser quelle que soit la forme (Date, ISO, FR)
            let baseDate = parseDateFr(dateFinRaw);
            if (!baseDate) baseDate = new Date();
            // Appliquer l'heure de fin
            try {
                const [h, m] = String(rapport.contenu.heureFin).split(':');
                baseDate.setHours(parseInt(h || '0', 10), parseInt(m || '0', 10), 0, 0);
            } catch(_) {}
            // Laisser parseDateFr détecter l'objet Date en aval
            dateToUse = baseDate;
        } 
        // PRIORITÉ 2: Sinon utiliser date_fin si disponible
        else if (rapport.contenu && rapport.contenu.date_fin) {
            dateToUse = rapport.contenu.date_fin;
        } 
        // PRIORITÉ 3: Sinon utiliser dateFin si disponible
        else if (rapport.contenu && rapport.contenu.dateFin) {
            dateToUse = rapport.contenu.dateFin;
        }
        
        // Correction : parser la date en heure locale systématiquement
        let dateObj = parseDateFr(dateToUse);
        const date = dateObj ? dateObj.toLocaleString('fr-FR', {
            day: '2-digit',
            month: '2-digit',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit'
        }) : '-';

        return `
            <tr>
                <td>${rapport.type}</td>
                <td>${rapport.id}</td>
                <td>${date}</td>
                <td>${rapport.utilisateur}</td>
                <td class="actions-btns">
                    <button class="action-btn action-view" title="Voir le PDF" onclick="afficherRapportPDF('${rapport.id}')">
                        <i class="fas fa-eye"></i>
                    </button>
                    <button class="action-btn action-measures" title="Voir les mesures relevées" onclick="afficherMesuresJSON('${rapport.id}')">
                        <i class="fas fa-chart-line"></i>
                    </button>
                    <button class="action-btn action-delete" title="Supprimer le rapport" onclick="supprimerRapport('${rapport.id}')">
                        <i class="fas fa-trash"></i>
                    </button>
                </td>
            </tr>
                `;
    }).join('');
}

// Fonction utilitaire pour parser une date française (dd/mm/yyyy HH:MM)
function parseDateFr(dateStr) {
    if (!dateStr) return null;
    // Si c'est déjà un objet Date, le retourner directement
    if (dateStr instanceof Date) {
        return dateStr;
    }
    // S'assurer que c'est une chaîne de caractères
    if (typeof dateStr !== 'string') {
        console.warn('parseDateFr: dateStr n\'est pas une chaîne:', dateStr);
        return null;
    }
    // Format français : "21/07/2025 16:17" ou "21/07/2025"
    const match = dateStr.match(/^([0-9]{2})\/([0-9]{2})\/([0-9]{4})(?:[ T]([0-9]{2}):([0-9]{2}))?/);
    if (match) {
        const [, day, month, year, hour = '00', minute = '00'] = match;
        // Crée la date en heure locale
        return new Date(parseInt(year), parseInt(month) - 1, parseInt(day), parseInt(hour), parseInt(minute), 0);
    }
    // Format ISO : "2025-07-21T16:17:00" ou "2025-07-21"
    const isoMatch = dateStr.match(/^([0-9]{4})-([0-9]{2})-([0-9]{2})(?:T([0-9]{2}):([0-9]{2}):([0-9]{2}))?/);
    if (isoMatch) {
        // Si la date ISO ne contient pas de fuseau, on suppose locale
        const [, year, month, day, hour = '00', minute = '00', second = '00'] = isoMatch;
        return new Date(parseInt(year), parseInt(month) - 1, parseInt(day), parseInt(hour), parseInt(minute), parseInt(second));
    }
    // Format avec timestamp
    if (dateStr.match(/^[0-9]{10,13}$/)) {
        return new Date(parseInt(dateStr));
    }
    // Sinon, essayer le format natif JavaScript
    const d = new Date(dateStr);
    if (!isNaN(d.getTime())) return d;
    console.warn('Format de date non reconnu:', dateStr);
    return null;
}

// Peupler automatiquement les filtres avec les données détectées
function populerFiltres(rapports) {
    const typeSelect = document.getElementById('filterType');
    const userSelect = document.getElementById('filterUser');
    
    if (!typeSelect || !userSelect) return;
    
    // Sauvegarder les valeurs actuelles
    const currentTypeValue = typeSelect.value;
    const currentUserValue = userSelect.value;
    
    // Extraire tous les types uniques
    const typesSet = new Set();
    const usersSet = new Set();
    
    rapports.forEach(rapport => {
        // Extraire le type de ronde (d'abord au niveau racine, puis dans contenu)
        let typeRonde = rapport.type || '';
        if (!typeRonde && rapport.contenu) {
            typeRonde = rapport.contenu.type_ronde || 
                       rapport.contenu.typeRonde || 
                       rapport.contenu.typePage || 
                       rapport.contenu.formulaire || 
                       '';
        }
        
        if (typeRonde && typeRonde.trim() !== '' && typeRonde !== 'Non défini') {
            typesSet.add(typeRonde);
        }
        
        // Extraire l'utilisateur (d'abord au niveau racine, puis dans contenu)
        let utilisateur = rapport.utilisateur || '';
        if (!utilisateur && rapport.contenu) {
            utilisateur = rapport.contenu.operateur || 
                         rapport.contenu.utilisateur || 
                         rapport.contenu.user || 
                         rapport.contenu.email || 
                         '';
        }
        
        if (utilisateur && utilisateur.trim() !== '' && utilisateur !== 'Non défini' && utilisateur !== 'Utilisateur inconnu') {
            usersSet.add(utilisateur);
        }
    });
    
    // Remplir le filtre des types
    typeSelect.innerHTML = '<option value="all">Tous les types</option>';
    Array.from(typesSet).sort().forEach(type => {
        const option = document.createElement('option');
        option.value = type;
        option.textContent = type;
        typeSelect.appendChild(option);
    });
    
    // Remplir le filtre des utilisateurs
    userSelect.innerHTML = '<option value="all">Tous les utilisateurs</option>';
    Array.from(usersSet).sort().forEach(user => {
        const option = document.createElement('option');
        option.value = user;
        option.textContent = user;
        userSelect.appendChild(option);
    });
    
    // Restaurer les valeurs précédentes si elles existent encore
    if (currentTypeValue && Array.from(typeSelect.options).some(opt => opt.value === currentTypeValue)) {
        typeSelect.value = currentTypeValue;
    }
    if (currentUserValue && Array.from(userSelect.options).some(opt => opt.value === currentUserValue)) {
        userSelect.value = currentUserValue;
    }
    
    console.log(`📋 [RAPPORTS] Filtres mis à jour: ${typesSet.size} types, ${usersSet.size} utilisateurs`);
}

// Mettre à jour les statistiques
function updateStats(rapports) {
    const total = rapports.length;
    
    // Tous les rapports affichés sont terminés car ils sont pré-filtrés côté BDD
    // avec WHERE r.statut = 'terminee' dans la requête SQL
    const termines = total;
    
    document.getElementById('totalRapports').textContent = total;
    document.getElementById('rapportsTermines').textContent = termines;
    
    console.log(`📊 [RAPPORTS] Stats mises à jour - Total: ${total}, Terminés: ${termines} (tous terminés car pré-filtrés côté BDD)`);
}

// Charger les options des filtres
function chargerOptionsFiltres(rapports) {
    // Utiliser notre nouvelle fonction complète pour peupler les filtres
    populerFiltres(rapports);
}

// Basculer l'affichage des filtres avancés
function toggleGeneralFilters() {
    const advancedFilters = document.getElementById('advancedFilters');
    const isVisible = advancedFilters.style.display !== 'none';
    
    advancedFilters.style.display = isVisible ? 'none' : 'block';
    
    const btn = document.getElementById('generalFilterBtn');
    if (isVisible) {
        btn.innerHTML = '<i class="fas fa-filter"></i> Filtres';
    } else {
        btn.innerHTML = '<i class="fas fa-filter"></i> Masquer';
    }
}

// Réinitialiser tous les filtres
function resetAllFilters() {
    document.getElementById('searchInput').value = '';
    document.getElementById('filterType').value = 'all';
    document.getElementById('filterUser').value = 'all';
    document.getElementById('dateStart').value = '';
    document.getElementById('dateEnd').value = '';
    
    // Réinitialiser le tri
    currentSortColumn = 'date';
    currentSortDirection = 'desc';
    
    filteredRapports = [...allRapports];
    currentPage = 1;
    
    // Appliquer le tri par défaut
    trierRapports(currentSortColumn);
    afficherRapportsPaginees();
    updateStats(filteredRapports);
    mettreAJourIconesTri();
    
    console.log('[RESET] Tri réinitialisé - Date décroissante par défaut');
}

// Voir un rapport
function voirRapport(rapportId) {
    (async () => {
        const rapport = allRapports.find(r => r.id === rapportId);
        if (!rapport) {
            console.error('Rapport non trouvé:', rapportId);
            return;
        }
        console.log('📋 [RAPPORTS] Ouverture (lecture JSON) du rapport:', rapportId);
        if (!(window.electron && window.electron.invoke)) {
            alert('API IPC indisponible');
            return;
        }
        try {
            const res = await window.electron.invoke('read-rapport-json', rapport.fichier);
            if (!res || !res.success) {
                alert('Lecture du rapport échouée');
                return;
            }
            const blob = new Blob([res.content], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const newWin = window.open('', '_blank');
            if (newWin) {
                newWin.document.write('<pre style="white-space:pre-wrap;word-wrap:break-word;font-family:monospace;">'+
                    escapeHtml(JSON.stringify(JSON.parse(res.content), null, 2))+'</pre>');
                newWin.document.close();
            }
            setTimeout(()=>URL.revokeObjectURL(url),60000);
        } catch(err){
            console.error('Erreur ouverture rapport:', err);
            alert('Erreur ouverture rapport: '+err.message);
        }
    })();
}

// Exporter un rapport
function exporterRapport(rapportId) {
    (async () => {
        const rapport = allRapports.find(r => r.id === rapportId);
        if (!rapport) {
            console.error('Rapport non trouvé:', rapportId);
            return;
        }
        console.log('📋 [RAPPORTS] Export (download JSON) du rapport:', rapportId);
        if (!(window.electron && window.electron.invoke)) {
            alert('API IPC indisponible');
            return;
        }
        try {
            const res = await window.electron.invoke('read-rapport-json', rapport.fichier);
            if (!res || !res.success) {
                alert('Lecture du rapport échouée');
                return;
            }
            const blob = new Blob([res.content], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `rapport_${rapport.id}.json`;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(()=>URL.revokeObjectURL(url), 60000);
        } catch(err){
            console.error('Erreur export rapport:', err);
            alert('Erreur export rapport: '+err.message);
        }
    })();
}

// Supprimer définitivement un rapport
async function supprimerRapport(rapportId) {
    const rapport = allRapports.find(r => r.id === rapportId);
    if (!rapport) {
        console.error('Rapport non trouvé:', rapportId);
        return;
    }
    
    // Confirmation avant suppression définitive
    if (!confirm(`⚠️ ATTENTION : Suppression définitive\n\nVoulez-vous vraiment supprimer définitivement le rapport "${rapport.id}" ?\n\nCette action est IRRÉVERSIBLE.`)) {
        return;
    }
    
    console.log('📋 [RAPPORTS] Suppression définitive du rapport:', rapportId);
    
    try {
        // Suppression définitive côté BDD (IPC)
        if (window.electron && window.electron.invoke) {
            const result = await window.electron.invoke('supprimer-rapport-definitivement', { rapportId });
            if (result && !result.success) {
                alert(`Erreur lors de la suppression définitive: ${result.error || 'Erreur inconnue'}`);
                return;
            }
        } else {
            console.error('[RAPPORTS] API preload indisponible pour supprimer-rapport-definitivement');
        }
        
        // Supprimer de la liste locale
        allRapports = allRapports.filter(r => r.id !== rapportId);
        filteredRapports = allRapports;
        
        // Rafraîchir l'affichage
        afficherRapports(filteredRapports);
        updateStats(filteredRapports);
        
        console.log('📋 [RAPPORTS] Rapport supprimé définitivement');
    } catch (error) {
        console.error('Erreur lors de la suppression définitive:', error);
        alert('Erreur lors de la suppression définitive du rapport');
    }
}




// Fonction globale pour afficher le PDF du rapport dans un nouvel onglet
window.afficherRapportPDF = async function(rondeId) {
    if (!(window.electron && window.electron.invoke)) {
        alert('IPC indisponible');
        return;
    }
    console.log('[RAPPORTS][PDF] Ouverture demande pour', rondeId);
    try {
        let result = await window.electron.invoke('get-rapport-pdf', { rondeId });
        if (!result || !result.buffer) {
            console.log('[RAPPORTS][PDF] Aucun PDF stocké, tentative de génération...');
            try {
                result = await window.electron.invoke('generate-pdf-from-rapport', { rondeId });
            } catch (gErr) {
                console.warn('[RAPPORTS][PDF] Génération échouée:', gErr.message);
            }
        }
        if (!result || !result.buffer) {
            alert('PDF indisponible pour ce rapport');
            return;
        }
        let pdfBuffer = result.buffer;
        if (pdfBuffer && pdfBuffer.type === 'Buffer' && Array.isArray(pdfBuffer.data)) {
            pdfBuffer = new Uint8Array(pdfBuffer.data);
        }
        const pdfBlob = new Blob([pdfBuffer], { type: 'application/pdf' });
        const url = URL.createObjectURL(pdfBlob);
        // Ouvre dans le navigateur / handler système
        window.open(url, '_blank');
        setTimeout(()=>URL.revokeObjectURL(url), 60000);
    } catch(e) {
        alert('Erreur PDF: '+e.message);
    }
}

// Variables globales pour les mesures
let currentMeasuresData = null;

// Fonction pour afficher les mesures
async function afficherMesuresJSON(rondeId) {
    try {
        console.log(`[MESURES] Récupération des mesures pour la ronde ${rondeId}...`);
        
        // Afficher le modal avec un indicateur de chargement
        document.getElementById('measuresRondeId').textContent = rondeId;
        document.getElementById('measuresTypeRonde').textContent = 'Chargement...';
        document.getElementById('measuresOperateur').textContent = 'Chargement...';
        document.getElementById('measuresDate').textContent = new Date().toLocaleString('fr-FR');
        
        // Afficher un message de chargement dans le tableau
        const tbody = document.getElementById('measuresTableBody');
        if (tbody) {
            tbody.innerHTML = '<tr><td colspan="6" style="text-align: center; color: #6c757d;">Chargement des mesures...</td></tr>';
        }
        
        // Marquer le modal comme actif pour éviter le nettoyage
        const modal = document.getElementById('measuresModal');
        modal.classList.add('active');
        modal.style.display = 'flex';
        
        // Récupérer les mesures depuis MinIO via IPC
        const result = await ipcRenderer.invoke('get-mesures-json', { rondeId });
        
        if (result.success) {
            // Stocker les données globalement
            currentMeasuresData = result.data;
            
            // Afficher les informations de base
            document.getElementById('measuresTypeRonde').textContent = result.data.typeRonde || 'Inconnu';
            document.getElementById('measuresOperateur').textContent = result.data.operateur?.nom_complet || 
                (result.data.operateur?.email || 'Opérateur inconnu');
            
            // Afficher la vue tableau par défaut
            afficherVueTableau();
            
            // Ajouter l'événement de copie
            document.getElementById('copyMeasuresBtn').onclick = () => {
                const textToCopy = generateTableText();
                navigator.clipboard.writeText(textToCopy)
                    .then(() => alert('Données copiées dans le presse-papiers !'))
                    .catch(err => console.error('Erreur de copie:', err));
            };
        } else {
            // Afficher l'erreur dans le tableau
            const tbody = document.getElementById('measuresTableBody');
            if (tbody) {
                tbody.innerHTML = `<tr><td colspan="6" style="text-align: center; color: #dc3545;">Erreur: ${result.error || 'Impossible de récupérer les mesures'}</td></tr>`;
            }
        }
    } catch (error) {
        console.error('[MESURES] Erreur:', error);
        // Afficher l'erreur dans le tableau
        const tbody = document.getElementById('measuresTableBody');
        if (tbody) {
            tbody.innerHTML = `<tr><td colspan="6" style="text-align: center; color: #dc3545;">Erreur: ${error.message}</td></tr>`;
        }
    }
}

// Fonction pour afficher la vue tableau
function afficherVueTableau() {
    if (currentMeasuresData) {
        genererTableau();
    }
}

// Fonction pour générer le tableau
function genererTableau() {
    const tbody = document.getElementById('measuresTableBody');
    tbody.innerHTML = '';
    
    if (!currentMeasuresData || !currentMeasuresData.mesures) {
        tbody.innerHTML = '<tr><td colspan="6" style="text-align: center; color: #6c757d;">Aucune mesure trouvée</td></tr>';
        return;
    }
    
    // Afficher les mesures de configuration
    currentMeasuresData.mesures.forEach(mesure => {
        const row = document.createElement('tr');
        
        const config = mesure.configuration;
        const saisie = mesure.mesure_saisie;
        
        row.innerHTML = `
            <td>${config.etape || '-'}</td>
            <td>${config.key_column || '-'}</td>
            <td class="question-cell">${config.question || '-'}</td>
            <td>${config.unite || '-'}</td>
            <td class="valeur-cell">${saisie ? saisie.valeur : '-'}</td>
            <td>${saisie ? new Date(saisie.date_mesure).toLocaleString('fr-FR') : '-'}</td>
        `;
        
        tbody.appendChild(row);
    });
    
    // Ajouter les données des capteurs si disponibles
    if (currentMeasuresData.donnees_capteurs && currentMeasuresData.donnees_capteurs.mesures_capteurs) {
        // Séparateur
        const separatorRow = document.createElement('tr');
        separatorRow.innerHTML = '<td colspan="6" style="background: #e9ecef; font-weight: bold; text-align: center; padding: 8px;">📊 DONNÉES DES CAPTEURS</td>';
        tbody.appendChild(separatorRow);
        
        // Données des capteurs
        currentMeasuresData.donnees_capteurs.mesures_capteurs.forEach(capteur => {
            const row = document.createElement('tr');
            row.style.backgroundColor = '#f8f9fa';
            
            row.innerHTML = `
                <td>-</td>
                <td>${capteur.capteur_id || '-'}</td>
                <td class="question-cell">${capteur.type || '-'} (${capteur.localisation || '-'})</td>
                <td>${capteur.unite || '-'}</td>
                <td class="valeur-cell">${capteur.valeur || '-'}</td>
                <td>${capteur.timestamp ? new Date(capteur.timestamp).toLocaleString('fr-FR') : '-'}</td>
            `;
            
            tbody.appendChild(row);
        });
    }
}

// Fonction pour générer le texte du tableau (pour la copie)
function generateTableText() {
    if (!currentMeasuresData || !currentMeasuresData.mesures) {
        return 'Aucune mesure trouvée';
    }
    
    let text = 'Étape\tKey Column\tQuestion\tUnité\tValeur saisie\tDate saisie\n';
    
    currentMeasuresData.mesures.forEach(mesure => {
        const config = mesure.configuration;
        const saisie = mesure.mesure_saisie;
        
        text += `${config.etape || '-'}\t`;
        text += `${config.key_column || '-'}\t`;
        text += `${config.question || '-'}\t`;
        text += `${config.unite || '-'}\t`;
        text += `${saisie ? saisie.valeur : '-'}\t`;
        text += `${saisie ? new Date(saisie.date_mesure).toLocaleString('fr-FR') : '-'}\n`;
    });
    
    return text;
}

// Fonction pour fermer le modal des mesures
function closeMeasuresModal() {
    const modal = document.getElementById('measuresModal');
    modal.style.display = 'none';
    modal.classList.remove('active');
    currentMeasuresData = null; // Vider le cache
}


