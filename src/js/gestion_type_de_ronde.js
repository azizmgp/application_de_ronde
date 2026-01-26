// Sandbox: suppression des require Node. Utiliser window.electron.invoke uniquement.
const invoke = (ch, ...args) => (window.electron && window.electron.invoke)
    ? window.electron.invoke(ch, ...args)
    : Promise.reject(new Error('API IPC indisponible'));

// Petites fonctions utilitaires nécessaires quand path n'est plus disponible
function basename(p) {
    if (!p) return '';
    return p.split('\\').pop().split('/').pop();
}

// Variables globales pour la pagination et la recherche
let currentPage = 1;
let itemsPerPage = 8; // Nombre de types de ronde par page
let filteredTypes = []; // Types de ronde filtrés par la recherche
let allTypes = []; // Tous les types de ronde
let selectedTypes = new Set(); // IDs des types sélectionnés
let sortOrder = 'desc'; // Ordre de tri par défaut (plus récent en premier)

// Variables globales pour éviter les re-renders
let isFormSubmitting = false;
let inputDebounceTimer = null;
let inputProtectionInterval = null;

document.addEventListener('DOMContentLoaded', () => {
    // Logs de debug supprimés pour éviter les re-renders
    
    // Récupération des éléments du DOM
    const form = document.getElementById('ajout-type-ronde-form');
    const nameInput = document.getElementById('type-ronde-name');
    const descriptionInput = document.getElementById('type-ronde-description');
    const fileInput = document.getElementById('type-ronde-file');
    const logoInput = document.getElementById('type-ronde-logo');
    const listeContainer = document.getElementById('liste-types-ronde');
    const popup = document.getElementById('popup-add-type');
    const btnAddType = document.getElementById('btn-add-type');
    const btnClosePopup = document.querySelector('.close-popup');
    const btnCancel = document.querySelector('.btn-cancel');
    const fileNameSpan = document.querySelector('.file-name');
    const logoNameSpan = document.querySelector('.logo-name');
    const searchInput = document.getElementById('search-types');
    const btnSort = document.getElementById('btn-sort');
    
    // Éléments pour la sélection multiple
    const bulkActions = document.getElementById('bulk-actions');
    const btnDeleteSelected = document.getElementById('btn-delete-selected');
    const selectionCount = document.getElementById('selection-count');
    const popupConfirmDelete = document.getElementById('popup-confirm-delete');
    const btnClosePopupConfirm = document.querySelector('.close-popup-confirm');
    const btnCancelDelete = document.getElementById('btn-cancel-delete');
    const btnConfirmDelete = document.getElementById('btn-confirm-delete');
    const deleteCount = document.getElementById('delete-count');

    // Ajout d'une fonction utilitaire pour afficher une erreur dans la modale
    function showTypeRondeError(message) {
        const errorDiv = document.getElementById('type-ronde-error');
        if (errorDiv) {
            // Si le message contient des retours à la ligne, utiliser innerHTML pour les préserver
            if (message.includes('\n')) {
                errorDiv.innerHTML = message.replace(/\n/g, '<br>');
            } else {
                errorDiv.textContent = message;
            }
            errorDiv.style.display = 'block';
            errorDiv.style.whiteSpace = 'pre-wrap'; // Préserver les retours à la ligne
            errorDiv.style.maxHeight = '300px';
            errorDiv.style.overflowY = 'auto';
        }
    }
    function clearTypeRondeError() {
        const errorDiv = document.getElementById('type-ronde-error');
        if (errorDiv) {
            errorDiv.textContent = '';
            errorDiv.style.display = 'none';
        }
    }

    // Définition de la fonction closeModal
    function closeModal() {
        // Logs de debug supprimés pour éviter les re-renders
        
        if (popup) {
            popup.classList.remove('active');
            // Forcer la fermeture avec display: none
            popup.style.display = 'none';
            // Logs de debug supprimés pour éviter les re-renders
        } else {
            // Logs de debug supprimés pour éviter les re-renders
        }
        
        if (form) {
            form.reset();
            if (fileNameSpan) fileNameSpan.textContent = 'Aucun fichier sélectionné';
            if (logoNameSpan) {
                logoNameSpan.textContent = 'Aucune image sélectionnée';
                logoNameSpan.innerHTML = 'Aucune image sélectionnée'; // Réinitialiser le HTML aussi
            }
            
            // Réinitialiser le mode édition
            form.removeAttribute('data-edit-id');
            const submitBtn = form.querySelector('.btn-submit');
            if (submitBtn) submitBtn.textContent = 'Ajouter';
            
            // Remettre l'attribut required sur le champ fichier Excel
            if (fileInput) fileInput.setAttribute('required', 'required');
        }
        
        // Garantir que tous les champs restent interactifs après fermeture
        // (important pour éviter les problèmes lors de la réouverture)
        // setTimeout(() => {
        //     ensureInputsAreActive();
        // }, 100);
        
        clearTypeRondeError();
    }

    // Chemins des fichiers - utiliser des chemins absolus
    // Chemins locaux supprimés: la gestion persistance passe par le backend (base + MinIO)

    // Fonction de gestion de la sélection
    function updateSelection() {
        const count = selectedTypes.size;
        selectionCount.textContent = `${count} sélectionné${count > 1 ? 's' : ''}`;
        
        if (count > 0) {
            bulkActions.style.display = 'flex';
        } else {
            bulkActions.style.display = 'none';
        }
        
        // Mettre à jour l'état des lignes sélectionnées
        document.querySelectorAll('.types-ronde-table tbody tr').forEach(row => {
            const checkbox = row.querySelector('.row-checkbox');
            if (checkbox && selectedTypes.has(checkbox.value)) {
                row.classList.add('selected');
            } else {
                row.classList.remove('selected');
            }
        });
        
        // Mettre à jour la case "Tout sélectionner"
        const selectAllCheckbox = document.querySelector('.select-all-checkbox');
        if (selectAllCheckbox) {
            const visibleCheckboxes = document.querySelectorAll('.row-checkbox');
            const visibleSelected = Array.from(visibleCheckboxes).filter(cb => selectedTypes.has(cb.value));
            
            if (visibleSelected.length === 0) {
                selectAllCheckbox.checked = false;
                selectAllCheckbox.indeterminate = false;
            } else if (visibleSelected.length === visibleCheckboxes.length) {
                selectAllCheckbox.checked = true;
                selectAllCheckbox.indeterminate = false;
            } else {
                selectAllCheckbox.checked = false;
                selectAllCheckbox.indeterminate = true;
            }
        }
    }

    // Fonction pour gérer la sélection individuelle
    window.toggleSelection = function(typeId, checkbox) {
        if (checkbox.checked) {
            selectedTypes.add(typeId);
        } else {
            selectedTypes.delete(typeId);
        }
        updateSelection();
    };

    // Fonction pour sélectionner/désélectionner tout
    window.toggleSelectAll = function(selectAllCheckbox) {
        const visibleCheckboxes = document.querySelectorAll('.row-checkbox');
        
        if (selectAllCheckbox.checked) {
            // Sélectionner tous les éléments visibles
            visibleCheckboxes.forEach(checkbox => {
                selectedTypes.add(checkbox.value);
                checkbox.checked = true;
            });
        } else {
            // Désélectionner tous les éléments visibles
            visibleCheckboxes.forEach(checkbox => {
                selectedTypes.delete(checkbox.value);
                checkbox.checked = false;
            });
        }
        updateSelection();
    };

    // Fonction de tri
    function handleSort() {
        sortOrder = sortOrder === 'desc' ? 'asc' : 'desc';
        
        // Mettre à jour l'apparence du bouton
        const icon = btnSort.querySelector('i');
        const text = btnSort.querySelector('span');
        
        if (sortOrder === 'desc') {
            icon.className = 'fas fa-sort-amount-down';
            text.textContent = 'Triés par date (plus récent)';
            btnSort.classList.remove('asc');
        } else {
            icon.className = 'fas fa-sort-amount-up';
            text.textContent = 'Triés par date (plus ancien)';
            btnSort.classList.add('asc');
        }
        
        // Appliquer le tri
        applySort();
    }
    
    // Fonction pour appliquer le tri
    function applySort() {
        filteredTypes.sort((a, b) => {
            const dateA = new Date(a.date_creation || a.created_at || 0);
            const dateB = new Date(b.date_creation || b.created_at || 0);
            
            if (sortOrder === 'desc') {
                return dateB - dateA; // Plus récent en premier
            } else {
                return dateA - dateB; // Plus ancien en premier
            }
        });
        
        currentPage = 1;
        updatePagination();
        displayTypes();
    }

    // Fonction de recherche
    function handleSearch(event) {
        const searchTerm = event.target.value.toLowerCase();
        filteredTypes = allTypes.filter(type => 
            (type.name || type.nom || '').toLowerCase().includes(searchTerm) ||
            (type.description || '').toLowerCase().includes(searchTerm)
        );
        currentPage = 1;
        applySort(); // Appliquer le tri après le filtrage
    }

    // Anti-blocage pour le champ de recherche (certains overlays pouvaient le rendre non interactif)
    (function protectSearchInput(){
        if (!searchInput) return;
        try {
            searchInput.removeAttribute('disabled');
            searchInput.readOnly = false;
            searchInput.style.pointerEvents = 'auto';
            searchInput.tabIndex = 0;
        } catch(_) {}

        // Observer toute tentative future de désactivation et restaurer l'interactivité
        const observer = new MutationObserver(() => {
            if (searchInput.disabled || searchInput.readOnly || getComputedStyle(searchInput).pointerEvents === 'none') {
                console.warn('[SEARCH] Réactivation automatique du champ de recherche');
                searchInput.disabled = false;
                searchInput.readOnly = false;
                searchInput.style.pointerEvents = 'auto';
            }
        });
        observer.observe(searchInput, { attributes: true, attributeFilter: ['disabled', 'readonly', 'style', 'class'] });

        searchInput.addEventListener('input', () => {
            searchInput.disabled = false;
            searchInput.readOnly = false;
            searchInput.style.pointerEvents = 'auto';
        });
        searchInput.addEventListener('click', () => {
            if (document.activeElement !== searchInput) searchInput.focus();
        });
    })();

    // Amélioration focus immédiat du champ de recherche (fixe le 1er clic parfois ignoré)
    try {
        const searchWrapper = document.querySelector('.search-wrapper');
        if (searchWrapper && searchInput) {
            // Forcer le focus au premier pointerdown dans la zone de recherche
            const focusSearch = () => {
                // réactiver et focus sans scroll
                searchInput.disabled = false;
                searchInput.readOnly = false;
                searchInput.style.pointerEvents = 'auto';
                searchInput.focus({ preventScroll: true });
                // placer le curseur en fin
                const v = searchInput.value;
                try { searchInput.setSelectionRange(v.length, v.length); } catch(_) {}
            };
            searchWrapper.addEventListener('pointerdown', focusSearch, { capture: true, passive: true });
            // Petit délai après chargement pour s'assurer que l'input est focusable immédiatement
            setTimeout(focusSearch, 120);
        }
    } catch(_) {}

    // Fonction de pagination
    function updatePagination() {
        const totalPages = Math.max(1, Math.ceil(filteredTypes.length / itemsPerPage));
        
        // Créer ou mettre à jour les contrôles de pagination
        let paginationContainer = document.querySelector('.pagination-container');
        if (!paginationContainer) {
            paginationContainer = document.createElement('div');
            paginationContainer.className = 'pagination-container';
            listeContainer.parentNode.appendChild(paginationContainer);
        }
        
        paginationContainer.innerHTML = `
            <div class="pagination-info">
                <span>Page ${currentPage} sur ${totalPages} (${filteredTypes.length} résultat${filteredTypes.length > 1 ? 's' : ''})</span>
            </div>
            <div class="pagination-controls">
                <button id="prev-page" ${currentPage === 1 ? 'disabled' : ''}>
                    <i class="fas fa-chevron-left"></i>
                </button>
                <span id="current-page">${currentPage}</span>
                <button id="next-page" ${currentPage === totalPages || filteredTypes.length === 0 ? 'disabled' : ''}>
                    <i class="fas fa-chevron-right"></i>
                </button>
            </div>
        `;
        
        // Ajouter les event listeners pour la pagination
        const prevPageBtn = document.getElementById('prev-page');
        const nextPageBtn = document.getElementById('next-page');
        
        if (prevPageBtn) {
            prevPageBtn.addEventListener('click', () => changePage(-1));
        }
        if (nextPageBtn) {
            nextPageBtn.addEventListener('click', () => changePage(1));
        }
    }

    // Navigation dans les pages
    function changePage(delta) {
        currentPage += delta;
        displayTypes();
        updatePagination();
    }

    // Affichage des types de ronde avec pagination
    function displayTypes() {
        // Correction : afficher tous les types, qu'ils aient un ID string ou entier
        const validTypes = filteredTypes; // Afficher tous les types
        const obsoleteTypes = filteredTypes.filter(type => typeof type.id === 'string' && type.id.startsWith('type_'));
        const start = (currentPage - 1) * itemsPerPage;
        const end = start + itemsPerPage;
        const typesToShow = validTypes.slice(start, end);

        if (typesToShow.length === 0) {
            listeContainer.innerHTML = `
                <div class="no-results">
                    <i class="fas fa-search"></i>
                    <p>Aucun type de ronde trouvé</p>
                </div>`;
            return;
        }

        let html = `
        <table class="types-ronde-table">
            <thead>
                <tr>
                    <th>
                        <input type="checkbox" class="select-all-checkbox" onchange="toggleSelectAll(this)" title="Tout sélectionner/désélectionner">
                    </th>
                    <th>Type de ronde</th>
                    <th>Description</th>
                    <th>Fichier</th>
                    <th>Date</th>
                    <th>Actions</th>
                </tr>
            </thead>
            <tbody>
        `;

        for (const type of typesToShow) {
            // Log temporaire pour debug logo
            console.log(`[DEBUG LOGO] Type:`, type.id, 'logoPath:', type.logoPath, 'type:', typeof type.logoPath);
            const logoHtml = type.logoPath && typeof type.logoPath === 'string' && type.logoPath.trim() !== ''
                ? `<div class="type-ronde-logo"><img src="${type.logoPath}" alt="Logo" style="max-width:32px;max-height:32px;border-radius:4px;box-shadow:0 1px 3px #0001;"></div>`
                : `<div class="type-ronde-logo"><i class="fas fa-file-alt"></i></div>`;
            const fileName = type.originalFileName || type.excel_path || type.filePath || '';
            const dateCreation = type.createdAt ? new Date(type.createdAt).toLocaleDateString('fr-FR') : 
                                (type.date_creation ? new Date(type.date_creation).toLocaleDateString('fr-FR') : '');
            const isSelected = selectedTypes.has(type.id.toString());
            html += `
            <tr ${isSelected ? 'class="selected"' : ''}>
                <td class="checkbox-cell">
                    <input type="checkbox" class="row-checkbox" value="${type.id}" 
                           ${isSelected ? 'checked' : ''} 
                           onchange="toggleSelection('${type.id}', this)">
                </td>
                <td>
                    <div class="type-ronde-info">
                        ${logoHtml}
                        <div class="type-ronde-details">
                            <p class="type-ronde-name">${type.name || type.nom || 'Sans nom'}</p>
                        </div>
                    </div>
                </td>
                <td class="description-cell">${type.description || 'Pas de description'}</td>
                <td>
                    <div class="type-ronde-file">
                        <i class="fas fa-file-excel"></i>
                        <span>${fileName ? basename(fileName) : 'Pas de fichier'}</span>
                    </div>
                </td>
                <td class="type-ronde-date">${dateCreation || '-'}</td>
                <td>
                    <div class="type-actions">
                        ${fileName ? 
                        `<button onclick="openExcelFile(${type.id})" class="btn-action" title="Voir le fichier Excel">
                            <i class="fas fa-external-link-alt"></i>
                        </button>` : ''}
                        <button onclick="editTypeRonde('${type.id}')" class="btn-action btn-edit" title="Modifier">
                            <i class="fas fa-pen"></i>
                        </button>
                        <button onclick="deleteTypeRonde('${type.id}')" class="btn-action btn-delete" title="Supprimer">
                            <i class="fas fa-trash"></i>
                        </button>
                    </div>
                </td>
            </tr>
            `;
        }

        html += `
            </tbody>
        </table>
        `;

        // Affichage d'un warning si des types obsolètes existent
        if (obsoleteTypes.length > 0) {
            html += `<div style="color:#dc2626;font-weight:bold;margin-top:16px;">⚠️ ${obsoleteTypes.length} type(s) de ronde obsolète(s) à id numérique non affiché(s). Veuillez les supprimer ou les migrer.</div>`;
        }

        listeContainer.innerHTML = html;
        updateSelection(); // Mettre à jour l'état des sélections après l'affichage
    }

    // Fonction pour supprimer les types sélectionnés
    function deleteSelectedTypes() {
        const selectedIds = Array.from(selectedTypes);
        if (selectedIds.length === 0) return;
        
        deleteCount.textContent = selectedIds.length;
        popupConfirmDelete.classList.add('active');
    }

    // Fonction pour confirmer la suppression multiple
    async function confirmDeleteSelected() {
        const selectedIds = Array.from(selectedTypes);
        let successCount = 0;
        let errorCount = 0;
        
        try {
            for (const id of selectedIds) {
                try {
                    const result = await ipcRenderer.invoke('delete-ronde-type', { id });
                    if (result && result.success) {
                        successCount++;
                    } else {
                        errorCount++;
                    }
                } catch (error) {
                    console.error(`Erreur lors de la suppression du type ${id}:`, error);
                    errorCount++;
                }
            }
            
            // Afficher le résultat
            if (errorCount === 0) {
                alert(`${successCount} type(s) de ronde supprimé(s) avec succès`);
            } else {
                alert(`${successCount} type(s) supprimé(s), ${errorCount} erreur(s)`);
            }
            
            // Réinitialiser la sélection et recharger
            selectedTypes.clear();
            updateSelection();
            chargerTypesDeRonde();
            
        } catch (error) {
            console.error('Erreur lors de la suppression multiple:', error);
            alert('Une erreur est survenue lors de la suppression');
        }
        
        popupConfirmDelete.classList.remove('active');
    }

    // Fonction pour ouvrir la modale proprement
    function openModal() {
        console.log('[MODAL] Ouverture du modal...');
        
        if (popup) {
            popup.classList.add('active');
            // S'assurer que le modal est visible
            popup.style.display = 'flex';
            // Réactiver tous les inputs
            enableInputs();
            console.log('[MODAL] Modal ouvert avec succès');
        } else {
            console.error('[MODAL] Élément popup non trouvé');
        }
        
        // Garantir que tous les champs sont interactifs
        // ensureInputsAreActive(); // Désactivé pour éviter les blocages
        clearTypeRondeError();
        
        // Focus sur le premier champ avec un délai pour s'assurer que le modal est visible
        setTimeout(() => {
            if (nameInput) {
                nameInput.focus();
                nameInput.click(); // Force la sélection
            }
        }, 150);
    }

    // Fonction pour s'assurer que les inputs restent toujours interactifs
    function ensureInputsAreActive() {
        const inputs = [nameInput, descriptionInput, fileInput, logoInput];
        
        inputs.forEach(input => {
            if (input) {
                // Retirer tous les attributs qui peuvent bloquer l'input
                input.disabled = false;
                input.readOnly = false;
                input.removeAttribute('disabled');
                input.removeAttribute('readonly');
                
                // Forcer les styles pour s'assurer qu'ils sont interactifs
                input.style.pointerEvents = 'auto';
                input.style.opacity = '1';
                input.style.cursor = 'text';
                input.tabIndex = 0;
                
                // Retirer les classes qui peuvent bloquer
                input.classList.remove('disabled', 'readonly', 'blocked');
                
                // Ajouter des événements de debounce pour éviter les re-renders
                // input.addEventListener('input', () => {
                //     clearTimeout(inputDebounceTimer);
                //     inputDebounceTimer = setTimeout(() => {
                //         // Logique de validation si nécessaire
                //     }, 100);
                // }); // Désactivé pour éviter les conflits
                
                // input.addEventListener('focus', () => {
                //     // S'assurer que l'input est focusable
                //     input.focus();
                // }); // Désactivé pour éviter les conflits
            }
        });
        
        // Logs de debug supprimés pour éviter les re-renders
    }

    // Système de surveillance automatique pour détecter et corriger les blocages
    function setupInputProtection() {
        const inputs = [nameInput, descriptionInput, fileInput, logoInput];
        
        // Nettoyer l'intervalle précédent s'il existe
        if (inputProtectionInterval) {
            clearInterval(inputProtectionInterval);
        }
        
        // Vérification périodique optimisée
        inputProtectionInterval = setInterval(() => {
            if (popup && popup.classList.contains('active')) {
                inputs.forEach(input => {
                    if (input && (input.disabled || input.readOnly || 
                        getComputedStyle(input).pointerEvents === 'none' ||
                        getComputedStyle(input).opacity === '0')) {
                        
                        // Logs de debug supprimés pour éviter les re-renders
                        ensureInputsAreActive();
                    }
                });
            }
        }, 2000); // Vérification toutes les 2 secondes (moins fréquent)

        // Observer les mutations pour détecter les changements d'attributs
        inputs.forEach(input => {
            if (input) {
                const observer = new MutationObserver(() => {
                    if (popup && popup.classList.contains('active')) {
                        if (input.disabled || input.readOnly) {
                            console.warn('[INPUT PROTECTION] Mutation détectée - réactivation du champ');
                            ensureInputsAreActive();
                        }
                    }
                });
                
                observer.observe(input, { 
                    attributes: true, 
                    attributeFilter: ['disabled', 'readonly', 'style', 'class'] 
                });

                // Événements de clic pour forcer la réactivation
                input.addEventListener('click', () => {
                    if (popup && popup.classList.contains('active')) {
                        // ensureInputsAreActive(); // Désactivé
                        setTimeout(() => input.focus(), 10);
                    }
                });

                // Événement de focus pour garantir l'interactivité
                input.addEventListener('focus', () => {
                    // ensureInputsAreActive(); // Désactivé
                });
            }
        });
    }

    // Fonction améliorée pour l'édition
    window.editTypeRonde = function(typeId) {
        console.log(`[EDIT] Tentative d'édition du type: ${typeId}`);
        
        const type = allTypes.find(t => t.id == typeId);
        if (!type) {
            console.error(`[EDIT] Type avec ID ${typeId} non trouvé dans allTypes`);
            alert('Type de ronde non trouvé');
            return;
        }
        
        console.log(`[EDIT] Type trouvé:`, type);
        
        // Vérifier que les éléments DOM existent
        if (!popup) {
            console.error('[EDIT] Élément popup non trouvé');
            alert('Erreur: interface de modification non disponible');
            return;
        }
        
        if (!nameInput || !descriptionInput || !fileNameSpan || !logoNameSpan || !form) {
            console.error('[EDIT] Éléments de formulaire manquants');
            alert('Erreur: formulaire non disponible');
            return;
        }
        
        try {
            // Ouvrir la popup
            popup.classList.add('active');
            popup.style.display = 'flex';
            // Réactiver tous les inputs
            enableInputs();
            console.log('[EDIT] Popup ouverte');
            
            // Garantir que tous les champs sont interactifs AVANT de les remplir
            // ensureInputsAreActive(); // Désactivé pour éviter les blocages
            
            // Pré-remplir les champs
            nameInput.value = type.name || type.nom || '';
            descriptionInput.value = type.description || '';
            fileNameSpan.textContent = type.originalFileName ? truncateFileName(type.originalFileName) : (type.excel_path ? truncateFileName(basename(type.excel_path)) : 'Aucun fichier sélectionné');
            fileNameSpan.title = type.originalFileName || type.excel_path || '';
            fileNameSpan.className = 'file-name-display';
            
            // --- Affichage du logo courant (nom + vignette) ---
            if (type.logoPath) {
                // Extraire le nom du fichier du chemin
                const logoFileName = type.logoPath.split('/').pop() || type.logoPath.split('\\').pop() || 'Logo';
                logoNameSpan.innerHTML = `<img src="${type.logoPath}" alt="logo" style="max-width:32px;max-height:32px;vertical-align:middle;margin-right:8px;border-radius:4px;box-shadow:0 1px 3px #0001;">${logoFileName}`;
                logoNameSpan.title = type.logoPath;
                console.log(`✅ [EDIT] Logo affiché pour type ${typeId}: ${type.logoPath}`);
            } else {
                logoNameSpan.textContent = 'Aucune image sélectionnée';
                logoNameSpan.title = '';
                console.log(`ℹ️ [EDIT] Pas de logo pour type ${typeId}`);
            }
            
            // Marquer le mode édition
            form.setAttribute('data-edit-id', typeId);
            
            // Adapter le bouton submit
            const submitBtn = form.querySelector('.btn-submit');
            if (submitBtn) {
                submitBtn.textContent = 'Enregistrer les modifications';
            }
            
            // --- Correction : retirer 'required' du champ fichier Excel en édition ---
            if (fileInput) {
                fileInput.removeAttribute('required');
            }
            
            clearTypeRondeError();
            
            // Focus sur le premier champ avec vérification d'interactivité
            setTimeout(() => {
                // ensureInputsAreActive(); // Double vérification - Désactivé
                if (nameInput) {
                    nameInput.focus();
                    nameInput.click(); // Force la sélection
                }
            }, 200);
            
            console.log(`[EDIT] ✅ Mode édition activé pour le type ${typeId}`);
            
        } catch (error) {
            console.error('[EDIT] Erreur lors de l\'ouverture du mode édition:', error);
            alert('Erreur lors de l\'ouverture du mode édition: ' + error.message);
        }
    };

    // Initialiser la protection des inputs (désactivée pour éviter les blocages)
    // setupInputProtection();
    
    // Fonction simple pour réactiver les champs si nécessaire
    window.reactiverChamps = function() {
        console.log('[REACTIVATION] Réactivation manuelle des champs...');
        if (nameInput) {
            nameInput.disabled = false;
            nameInput.readOnly = false;
            nameInput.style.pointerEvents = 'auto';
        }
        if (descriptionInput) {
            descriptionInput.disabled = false;
            descriptionInput.readOnly = false;
            descriptionInput.style.pointerEvents = 'auto';
        }
        if (fileInput) {
            fileInput.disabled = false;
            fileInput.readOnly = false;
            fileInput.style.pointerEvents = 'auto';
        }
        if (logoInput) {
            logoInput.disabled = false;
            logoInput.readOnly = false;
            logoInput.style.pointerEvents = 'auto';
        }
        console.log('[REACTIVATION] Champs réactivés !');
    };

    // Événements pour ouvrir et fermer la popup
    if (btnAddType) {
        btnAddType.addEventListener('click', openModal);
    }
    if (btnClosePopup) {
        btnClosePopup.addEventListener('click', closeModal);
    }
    if (btnCancel) {
        btnCancel.addEventListener('click', closeModal);
    }

    // Fermer la popup en cliquant sur l'overlay
    if (popup) {
        popup.addEventListener('click', (e) => {
            if (e.target === popup) {
                closeModal();
            }
        });
    }

    // Fermer la popup avec la touche Escape
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            if (popup && popup.classList.contains('active')) {
                closeModal();
            }
            if (popupConfirmDelete && popupConfirmDelete.classList.contains('active')) {
                popupConfirmDelete.classList.remove('active');
            }
        }
    });

    // Gestion de la popup de confirmation de suppression
    if (btnDeleteSelected) {
        btnDeleteSelected.addEventListener('click', deleteSelectedTypes);
    }
    
    if (btnClosePopupConfirm) {
        btnClosePopupConfirm.addEventListener('click', () => {
            popupConfirmDelete.classList.remove('active');
        });
    }
    
    if (btnCancelDelete) {
        btnCancelDelete.addEventListener('click', () => {
            popupConfirmDelete.classList.remove('active');
        });
    }
    
    if (btnConfirmDelete) {
        btnConfirmDelete.addEventListener('click', confirmDeleteSelected);
    }

    // Fermer la popup de confirmation en cliquant sur l'overlay
    if (popupConfirmDelete) {
        popupConfirmDelete.addEventListener('click', (e) => {
            if (e.target === popupConfirmDelete) {
                popupConfirmDelete.classList.remove('active');
            }
        });
    }

    // Fonction pour tronquer les noms de fichiers longs
    function truncateFileName(fileName, maxLength = 30) {
        if (fileName.length <= maxLength) return fileName;
        
        // Garder l'extension et tronquer le nom
        const extension = fileName.split('.').pop();
        const name = fileName.substring(0, fileName.length - extension.length - 1);
        const truncatedName = name.substring(0, maxLength - extension.length - 3) + '...';
        
        return truncatedName + '.' + extension;
    }
    
    // Mise à jour du nom de fichier sélectionné
    fileInput.addEventListener('change', () => {
        if (fileInput.files.length > 0) {
            const fileName = fileInput.files[0].name;
            fileNameSpan.textContent = truncateFileName(fileName);
            fileNameSpan.title = fileName; // Affichage complet au survol
        } else {
            fileNameSpan.textContent = 'Aucun fichier sélectionné';
            fileNameSpan.title = '';
        }
    });

    logoInput.addEventListener('change', () => {
        if (logoInput.files.length > 0) {
            const logoName = logoInput.files[0].name;
            logoNameSpan.textContent = truncateFileName(logoName);
            logoNameSpan.title = logoName; // Affichage complet au survol
            logoNameSpan.className = 'file-name-display';
        } else {
            logoNameSpan.textContent = 'Aucune image sélectionnée';
            logoNameSpan.title = '';
        }
    });

    // Activer les inputs et vérifier leur état
    function enableInputs() {
        if (nameInput) {
            nameInput.disabled = false;
            nameInput.readOnly = false;
            nameInput.style.pointerEvents = 'auto';
        }
        if (descriptionInput) {
            descriptionInput.disabled = false;
            descriptionInput.readOnly = false;
            descriptionInput.style.pointerEvents = 'auto';
        }
        if (fileInput) {
            fileInput.disabled = false;
            fileInput.readOnly = false;
            fileInput.style.pointerEvents = 'auto';
        }
        if (logoInput) {
            logoInput.disabled = false;
            logoInput.readOnly = false;
            logoInput.style.pointerEvents = 'auto';
        }
        
        // Ajouter des événements de validation
        nameInput.addEventListener('input', validateName);
        fileInput.addEventListener('change', validateFile);
    }

    // Validation du nom
    function validateName() {
        const name = nameInput.value.trim();
        if (name.length < 2) {
            nameInput.setCustomValidity('Le nom doit contenir au moins 2 caractères');
        } else {
            nameInput.setCustomValidity('');
        }
        nameInput.reportValidity();
    }

    // Validation du fichier
    function validateFile() {
        const file = fileInput.files[0];
        if (file) {
            const nameLower = file.name.toLowerCase();
            if (!nameLower.endsWith('.xlsx') && !nameLower.endsWith('.xls')) {
                fileInput.setCustomValidity('Veuillez sélectionner un fichier Excel (.xlsx ou .xls)');
            } else {
                fileInput.setCustomValidity('');
            }
        } else {
            fileInput.setCustomValidity('Veuillez sélectionner un fichier');
        }
        fileInput.reportValidity();
    }

    // Écouteur pour le formulaire d'ajout
    if (form) {
        form.addEventListener('submit', async function(e) {
            e.preventDefault();
            
            // Protection contre les soumissions multiples
            if (isFormSubmitting) return;
            isFormSubmitting = true;
            
            const editId = form.getAttribute('data-edit-id');
            if (editId) {
                // Mode édition - utiliser les handlers IPC pour sauvegarder en base de données
                try {
                    const nom = nameInput.value.trim();
                    const description = descriptionInput.value.trim();
                    
                    if (!nom) {
                        showTypeRondeError('Le nom est requis.');
                        isFormSubmitting = false;
                        return;
                    }

                    // Logs de debug supprimés pour éviter les re-renders
                    
                    // Préparer les données de modification
                    const updateData = {
                        id: editId,
                        nom: nom,
                        description: description
                    };

                    // Gérer le nouveau fichier Excel s'il y en a un
                    if (fileInput && fileInput.files && fileInput.files.length > 0) {
                        const excelFile = fileInput.files[0];
                        updateData.excelPath = excelFile.path;
                        // Logs de debug supprimés pour éviter les re-renders
                    }

                    // Appeler le handler IPC pour mettre à jour le type de ronde
                    const result = await invoke('update-ronde-type', updateData);

                    if (result.success) {
                        // Gérer le nouveau logo s'il y en a un
                        if (logoInput && logoInput.files && logoInput.files.length > 0) {
                            const logoFile = logoInput.files[0];
                            // Logs de debug supprimés pour éviter les re-renders
                            
                            // Lire le fichier logo
                            const reader = new FileReader();
                            reader.onload = async function(event) {
                                try {
                                    const logoBuffer = new Uint8Array(event.target.result);
                                    
                                    // Envoyer le logo au serveur
                                    const logoResult = await window.electron.invoke('save-ronde-type-logo', {
                                        typeId: editId,
                                        logoFile: { name: logoFile.name, type: logoFile.type, buffer: Array.from(logoBuffer) }
                                    });
                                    
                                    if (!logoResult.success) {
                                        console.error('Erreur lors de l\'upload du logo:', logoResult.error);
                                        alert('Erreur lors de la sauvegarde du logo, mais les autres modifications ont été sauvegardées.');
                                    } else {
                                        console.log('Logo uploadé avec succès:', logoResult.path);
                                    }
                                    
                                    // Recharger la liste après l'upload du logo
                                    await chargerTypesDeRonde();
                                    alert('Type de ronde modifié avec succès !');
                                    closeModal();
                                    
                                } catch (logoError) {
                                    console.error('Erreur lors de la lecture du logo:', logoError);
                                    alert('Erreur lors de la sauvegarde du logo, mais les autres modifications ont été sauvegardées.');
                                    // Recharger quand même la liste
                                    await chargerTypesDeRonde();
                                    closeModal();
                                }
                            };
                            reader.readAsArrayBuffer(logoFile);
                        } else {
                            // Pas de nouveau logo, juste recharger la liste
                            alert('Type de ronde modifié avec succès !');
                            await chargerTypesDeRonde();
                            closeModal();
                        }
                    } else {
                        throw new Error(result.error || 'Une erreur inconnue est survenue.');
                    }
                } catch (error) {
                    // Logs de debug supprimés pour éviter les re-renders
                    alert(`Erreur: ${error.message}`);
                } finally {
                    isFormSubmitting = false;
                }
                
                // Réinitialiser le formulaire
                form.removeAttribute('data-edit-id');
                const submitBtn = form.querySelector('.btn-submit');
                if (submitBtn) submitBtn.textContent = 'Ajouter';
                // --- Correction : remettre 'required' en mode ajout ---
                if (fileInput) fileInput.setAttribute('required', 'required');
                return;
            }
            // Sinon, mode ajout normal
            const nom = nameInput.value.trim();
            const description = descriptionInput.value.trim();
            const excelFile = fileInput.files[0];

            if (!nom || !excelFile) {
                showTypeRondeError('Le nom et le fichier Excel sont requis.');
                return;
            }

            try {
                // Récupérer l'utilisateur connecté depuis le localStorage
                const user = JSON.parse(localStorage.getItem('user'));
                if (!user || !user.id) {
                    showTypeRondeError("Erreur: Utilisateur non identifié. Veuillez vous reconnecter.");
                    return;
                }

                // Laisser la base générer l'ID automatiquement
                const result = await invoke('import-type-de-ronde', {
                    nom: nom,
                    description: description,
                    excelPath: excelFile.path,
                    createdBy: user.id // Utiliser l'ID de l'utilisateur connecté
                });

                if (result.success) {
                    clearTypeRondeError();
                    const typeId = result.id; // Sauvegarder l'ID du type de ronde créé
                    console.log('[TYPE RONDE] Type de ronde créé avec ID:', typeId);
                    
                    // Si un logo a été sélectionné, l'uploader également
                    if (logoInput.files.length > 0) {
                        const logoFile = logoInput.files[0];
                        console.log('[TYPE RONDE] Upload du logo:', logoFile.name, 'pour type ID:', typeId);
                        const reader = new FileReader();
                        
                        reader.onload = async function(event) {
                            try {
                                console.log('[TYPE RONDE] FileReader onload déclenché');
                                const logoBuffer = new Uint8Array(event.target.result);
                                console.log('[TYPE RONDE] Logo lu, taille:', logoBuffer.length, 'bytes');
                                
                                console.log('[TYPE RONDE] Appel de save-ronde-type-logo...');
                                const logoResult = await window.electron.invoke('save-ronde-type-logo', {
                                    typeId: typeId,
                                    logoFile: { name: logoFile.name, type: logoFile.type, buffer: Array.from(logoBuffer) }
                                });
                                
                                console.log('[TYPE RONDE] Résultat save-ronde-type-logo:', logoResult);
                                
                                if (logoResult && logoResult.success) {
                                    console.log('[TYPE RONDE] Logo uploadé avec succès:', logoResult.path);
                                    alert('Type de ronde ajouté avec succès !');
                                } else {
                                    console.error('[TYPE RONDE] Erreur upload logo:', logoResult?.error);
                                    alert('Type de ronde ajouté, mais erreur lors de la sauvegarde du logo: ' + (logoResult?.error || 'Erreur inconnue'));
                                }
                                
                                // Attendre un peu pour que le logo soit bien sauvegardé
                                await new Promise(resolve => setTimeout(resolve, 500));
                                await chargerTypesDeRonde();
                                closeModal();
                            } catch (logoError) {
                                console.error('Erreur lors de la lecture du logo:', logoError);
                                console.error('Stack trace:', logoError.stack);
                                alert('Erreur lors de la sauvegarde du logo, mais le type a été ajouté.');
                                await chargerTypesDeRonde();
                                closeModal();
                            }
                        };
                        
                        reader.onerror = function(event) {
                            console.error('[TYPE RONDE] Erreur FileReader:', event);
                            alert('Erreur lors de la lecture du fichier logo.');
                        };
                        
                        console.log('[TYPE RONDE] Démarrage de la lecture du logo...');
                        reader.readAsArrayBuffer(logoFile);
                    } else {
                        // Pas de logo, juste afficher le succès et fermer
                        alert('Type de ronde ajouté avec succès !');
                        // Petit délai pour s'assurer que tout est bien sauvegardé
                        await new Promise(resolve => setTimeout(resolve, 200));
                        await chargerTypesDeRonde();
                        closeModal();
                    }
                } else {
                    // Gestion des erreurs de validation détaillées
                    if (result.validationErrors && result.validationErrors.length > 0) {
                        let errorMessage = 'Erreurs de validation du fichier Excel:\n\n';
                        result.validationErrors.forEach((error, index) => {
                            errorMessage += `${index + 1}. ${error}\n`;
                        });
                        
                        if (result.validationWarnings && result.validationWarnings.length > 0) {
                            errorMessage += '\nAvertissements:\n';
                            result.validationWarnings.forEach((warning, index) => {
                                errorMessage += `${index + 1}. ${warning}\n`;
                            });
                        }
                        
                        showTypeRondeError(errorMessage);
                    } else {
                        showTypeRondeError(result.error || 'Une erreur inconnue est survenue.');
                    }
                    return;
                }
            } catch (error) {
                // Logs de debug supprimés pour éviter les re-renders
                showTypeRondeError(error.message || 'Erreur inconnue lors de l\'ajout du type de ronde.');
            } finally {
                isFormSubmitting = false;
            }
        });
    }

    // Nouvelle fonction: ouverture fiable par ID (évite collisions excel_path)
    window.openExcelFile = async function(typeId) {
        if (typeId === undefined || typeId === null || isNaN(Number(typeId))) {
            alert('ID de type invalide');
            return;
        }
        const loadingDiv = document.createElement('div');
        loadingDiv.innerHTML = `
            <div style="position: fixed; top: 20px; right: 20px; background: #4CAF50; 
                       color: white; padding: 12px 20px; border-radius: 8px; z-index: 10000; 
                       font-family: 'Segoe UI', sans-serif; box-shadow: 0 4px 12px rgba(0,0,0,0.3);">
                <i class="fas fa-download fa-spin"></i> Ouverture Excel (ID ${typeId})...
            </div>`;
        document.body.appendChild(loadingDiv);
        try {
            console.log(`📊 [EXCEL BY ID] Ouverture typeId=${typeId}`);
            const result = await invoke('open-excel-by-id', { typeId });
            if (result.success) {
                loadingDiv.innerHTML = `
                <div style=\"position: fixed; top: 20px; right: 20px; background: #4CAF50; 
                           color: white; padding: 12px 20px; border-radius: 8px; z-index: 10000; 
                           font-family: 'Segoe UI', sans-serif; box-shadow: 0 4px 12px rgba(0,0,0,0.3);\">
                    <i class=\"fas fa-check\"></i> Excel ouvert (${result.source})
                </div>`;
                console.log('✅ [EXCEL BY ID] Ouverture réussie via', result.source);
                setTimeout(() => document.body.removeChild(loadingDiv), 2200);
            } else {
                throw new Error(result.error || 'Ouverture échouée');
            }
        } catch(error) {
            console.error('❌ [EXCEL BY ID] Erreur:', error);
            if (loadingDiv.parentNode) document.body.removeChild(loadingDiv);
            alert(`❌ Impossible d'ouvrir le fichier Excel (ID ${typeId}):\n\n${error.message}`);
        }
    };

    // Fonction pour supprimer un type de ronde
    window.deleteTypeRonde = async function(id) {
        if (!id) {
            console.error("ID du type de ronde non fourni pour la suppression");
            return;
        }
    
        if (confirm('Êtes-vous sûr de vouloir supprimer ce type de ronde ?')) {
            try {
                console.log(`Tentative de suppression du type de ronde avec ID: ${id}`);
                
                // Utiliser l'IPC pour communiquer avec le main process qui fera la suppression en base de données
                const result = await invoke('delete-ronde-type', { id });
                
                if (result && result.success) {
                    console.log(`Type de ronde supprimé avec succès: ${id}`);
                    
                    // Message différent selon si le type a été désactivé ou complètement supprimé
                    const action = result.action === 'desactive' 
                        ? 'désactivé (car utilisé dans des rondes ou mesures)' 
                        : 'supprimé';
                    
                    alert(`Type de ronde ${action} avec succès`);
                    
                    // Recharger la liste des types de ronde
                    chargerTypesDeRonde();
                } else {
                    console.error('Échec de la suppression du type de ronde:', result?.error || 'Erreur inconnue');
                    alert(`Échec de la suppression: ${result?.error || 'Type de ronde non trouvé'}`);
                }
            } catch (error) {
                console.error('Erreur lors de la suppression:', error);
                alert('Une erreur est survenue lors de la suppression du type de ronde');
            }
        }
    };

    // Fonction pour charger les types de ronde
    async function chargerTypesDeRonde() {
        try {
            // Utilise le handler qui lit la table ronde_types en base
            const res = await invoke('get-ronde-types-full');
            if (res.success && Array.isArray(res.types)) {
                // Filtrer pour ne garder que les types actifs
                allTypes = res.types.filter(type => type.actif !== false);
                // Pour chaque type, récupérer l'URL du logo si disponible
                for (const type of allTypes) {
                        try {
                            const logoResult = await invoke('get-type-ronde-logo', type.id, null);
                            if (logoResult.success) {
                                // Le backend retourne base64 et mimeType
                            type.logoPath = `data:${logoResult.mimeType};base64,${logoResult.base64}`;
                                console.log(`✅ [LOGO] Logo trouvé pour type ${type.id}: ${logoResult.mimeType}, ${logoResult.base64.length} chars`);
                            } else {
                                console.log(`ℹ️ [LOGO] Pas de logo pour type ${type.id}: ${logoResult.error}`);
                            }
                        } catch (logoError) {
                            console.warn(`Erreur lors de la récupération du logo pour le type ${type.id}:`, logoError);
                    }
                }
                // --- Correction : réinitialiser recherche, pagination et filteredTypes ---
                if (searchInput) searchInput.value = '';
                filteredTypes = [...allTypes];
                currentPage = 1;
                // Ajout du log des ids
                console.log('[DEBUG] Liste des ids de types de ronde chargés:', allTypes.map(t => t.id));
                applySort(); // Appliquer le tri après le chargement
            } else {
                listeContainer.innerHTML = "<div class='no-results'><i class='fas fa-exclamation-triangle'></i><p>Aucun type de ronde trouvé.</p></div>";
            }
        } catch (e) {
            listeContainer.innerHTML = "<div class='no-results'><i class='fas fa-exclamation-triangle'></i><p>Erreur lors du chargement des types de ronde.</p></div>";
        }
    }

    // Event listeners pour la recherche et le tri
    if (searchInput) {
        searchInput.addEventListener('input', handleSearch);
    }
    
    if (btnSort) {
        btnSort.addEventListener('click', handleSort);
    }

    // Initialisation
    enableInputs();
    chargerTypesDeRonde();

    // Empêcher la fermeture du popup lors du clic sur le contenu
    document.querySelector('.popup-content').addEventListener('click', (event) => {
        event.stopPropagation();
    });

    // Ajouter un gestionnaire sur le popup pour fermer au clic à l'extérieur
    popup.addEventListener('click', (event) => {
        // Si on clique sur le fond transparent (popup), mais pas sur son contenu
        if (event.target === popup) {
            popup.classList.remove('active');
            form.reset();
            fileNameSpan.textContent = 'Aucun fichier sélectionné';
            logoNameSpan.textContent = 'Aucune image sélectionnée';
        }
    });

    // Gestion du popup de confirmation
    popupConfirmDelete.addEventListener('click', (event) => {
        if (event.target === popupConfirmDelete) {
            popupConfirmDelete.classList.remove('active');
        }
    });

    // Assurer le focus sur les champs de saisie
    document.querySelectorAll('.form-group input:not([type="file"])').forEach(input => {
        input.addEventListener('click', function(event) {
            event.stopPropagation();
        });
    });

    // --- Ajout de la logique d'édition ---
    window.editTypeRonde = function(typeId) {
        console.log(`[EDIT] Tentative d'édition du type: ${typeId}`);
        
        const type = allTypes.find(t => t.id == typeId);
        if (!type) {
            console.error(`[EDIT] Type avec ID ${typeId} non trouvé dans allTypes`);
            alert('Type de ronde non trouvé');
            return;
        }
        
        console.log(`[EDIT] Type trouvé:`, type);
        
        // Vérifier que les éléments DOM existent
        if (!popup) {
            console.error('[EDIT] Élément popup non trouvé');
            alert('Erreur: interface de modification non disponible');
            return;
        }
        
        if (!nameInput || !descriptionInput || !fileNameSpan || !logoNameSpan || !form) {
            console.error('[EDIT] Éléments de formulaire manquants');
            alert('Erreur: formulaire non disponible');
            return;
        }
        
        try {
            // Ouvrir la popup
            popup.classList.add('active');
            console.log('[EDIT] Popup ouverte');
            
            // Pré-remplir les champs
            nameInput.value = type.name || type.nom || '';
            descriptionInput.value = type.description || '';
            fileNameSpan.textContent = type.originalFileName ? truncateFileName(type.originalFileName) : (type.excel_path ? truncateFileName(basename(type.excel_path)) : 'Aucun fichier sélectionné');
            fileNameSpan.title = type.originalFileName || type.excel_path || '';
            fileNameSpan.className = 'file-name-display';
            
            // --- Affichage du logo courant (nom + vignette) ---
            if (type.logoPath) {
                // Extraire le nom du fichier du chemin
                const logoFileName = type.logoPath.split('/').pop() || type.logoPath.split('\\').pop() || 'Logo';
                logoNameSpan.innerHTML = `<img src="${type.logoPath}" alt="logo" style="max-width:32px;max-height:32px;vertical-align:middle;margin-right:8px;border-radius:4px;box-shadow:0 1px 3px #0001;">${logoFileName}`;
                logoNameSpan.title = type.logoPath;
                console.log(`✅ [EDIT] Logo affiché pour type ${typeId}: ${type.logoPath}`);
            } else {
                logoNameSpan.textContent = 'Aucune image sélectionnée';
                logoNameSpan.title = '';
                console.log(`ℹ️ [EDIT] Pas de logo pour type ${typeId}`);
            }
            
            // Marquer le mode édition
            form.setAttribute('data-edit-id', typeId);
            
            // Adapter le bouton submit
            const submitBtn = form.querySelector('.btn-submit');
            if (submitBtn) {
                submitBtn.textContent = 'Enregistrer les modifications';
            }
            
            // --- Correction : retirer 'required' du champ fichier Excel en édition ---
            if (fileInput) {
                fileInput.removeAttribute('required');
            }
            
            // Réactiver tous les champs
            nameInput.disabled = false;
            descriptionInput.disabled = false;
            fileInput.disabled = false;
            logoInput.disabled = false;
            clearTypeRondeError();
            
            // Focus sur le premier champ
            setTimeout(() => {
                if (nameInput) nameInput.focus();
            }, 200);
            
            console.log(`[EDIT] ✅ Mode édition activé pour le type ${typeId}`);
            
        } catch (error) {
            console.error('[EDIT] Erreur lors de l\'ouverture du mode édition:', error);
            alert('Erreur lors de l\'ouverture du mode édition: ' + error.message);
        }
    };
});
