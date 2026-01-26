const { ipcRenderer } = require('electron');
const fs = require('fs');
const path = require('path');

// Définir le chemin de base pour les données
const BASE_PATH = path.join(__dirname, '..', 'data');
const TYPES_RONDE_PATH = path.join(BASE_PATH, 'type_de_ronde');
const EXCEL_PATH = path.join(BASE_PATH, 'excel');

document.addEventListener('DOMContentLoaded', () => {
    console.log('Page nouvelle ronde chargée');
    console.log('Chemins de base:', {
        BASE_PATH,
        TYPES_RONDE_PATH,
        EXCEL_PATH
    });
    
    // Créer les dossiers s'ils n'existent pas
    [BASE_PATH, TYPES_RONDE_PATH, EXCEL_PATH].forEach(dir => {
        if (!fs.existsSync(dir)) {
            console.log(`Création du dossier: ${dir}`);
            fs.mkdirSync(dir, { recursive: true });
        }
    });
    
    // Charger les types de ronde
    loadRoundTypes();
});

async function loadRoundTypes() {
    try {
        console.log('Chargement des types de ronde...');
        const types = await ipcRenderer.invoke('get-round-types');
        // Log de debug supprimé
        
        // Vérifier l'accès aux fichiers de configuration pour chaque type
        const typesWithValidConfig = types.map(type => {
                    // Logs de debug supprimés
        
        // Utiliser directement le filePath du JSON
        const excelPath = type.filePath;
        const excelExists = fs.existsSync(excelPath);
            
            return {
                ...type,
                id: type.name.replace(/\s+/g, '_'), // Créer un ID à partir du nom
                isValid: excelExists,
                error: !excelExists ? 'Fichier Excel introuvable' : null
            };
        });

        displayRoundTypes(typesWithValidConfig);
    } catch (error) {
        console.error('Erreur lors du chargement des types de ronde:', error);
        showErrorMessage(error.message);
    }
}

function displayRoundTypes(types) {
    // Log de debug supprimé
    const listContainer = document.querySelector('.types-ronde-list');
    const noTypesMessage = document.querySelector('.no-types-message');

    if (!types || types.length === 0) {
        // Log de debug supprimé
        listContainer.style.display = 'none';
        noTypesMessage.style.display = 'block';
        return;
    }

    listContainer.style.display = 'grid';
    noTypesMessage.style.display = 'none';
    listContainer.innerHTML = '';

    types.forEach(type => {
        const card = createRoundTypeCard(type);
        listContainer.appendChild(card);
    });
}

function createRoundTypeCard(type) {
    // Log de debug supprimé
    const card = document.createElement('div');
    card.className = 'type-ronde-card';
    
    if (!type.isValid) {
        card.classList.add('invalid-config');
    }

    card.innerHTML = `
        <div class="type-ronde-header">
            <h3>${type.name}</h3>
            ${type.createdAt ? `<span class="type-ronde-date">${new Date(type.createdAt).toLocaleDateString()}</span>` : ''}
        </div>
        <p class="type-ronde-description">${type.description || 'Aucune description disponible'}</p>
        ${type.error ? `<div class="error-message">${type.error}</div>` : ''}
        <div class="type-ronde-actions">
            ${type.isValid ? 
                `<button class="btn-select" onclick="selectRoundType('${type.id}', '${type.filePath}')">
                    <i class="fas fa-play"></i> Sélectionner
                </button>` :
                `<button class="btn-configure" onclick="configureRoundType('${type.id}')">
                    <i class="fas fa-cog"></i> Reconfigurer
                </button>`
            }
        </div>
    `;

    return card;
}

function selectRoundType(typeId, excelPath) {
    // Log de debug supprimé
    
    // Vérifier que le fichier Excel existe toujours
    if (!fs.existsSync(excelPath)) {
        console.error('Fichier Excel introuvable:', excelPath);
        showErrorMessage(`Le fichier Excel est introuvable: ${excelPath}`);
        return;
    }

    try {
        // Stocker le chemin du fichier Excel dans le localStorage
        localStorage.setItem('currentRondeExcelPath', excelPath);
        // Log de debug supprimé
        
        // Envoyer le type sélectionné au processus principal
        ipcRenderer.send('set-selected-round-type', { typeId, excelPath });
        
        // Rediriger vers la page de configuration de la ronde
        window.location.href = 'configurer-ronde.html';
    } catch (error) {
        console.error('Erreur lors de la sélection du type de ronde:', error);
        showErrorMessage(error.message);
    }
}

function configureRoundType(typeId) {
    console.log('Redirection vers la configuration du type:', typeId);
    window.location.href = `gestion_type_de_ronde.html?edit=${typeId}`;
}

function showErrorMessage(message) {
    console.error('Affichage du message d\'erreur:', message);
    const container = document.querySelector('.container');
    const existingError = container.querySelector('.error-message');
    
    if (existingError) {
        existingError.remove();
    }
    
    const errorDiv = document.createElement('div');
    errorDiv.className = 'error-message';
    errorDiv.innerHTML = `
        <p>${message}</p>
        <button onclick="loadRoundTypes()" class="btn-primary">
            <i class="fas fa-sync"></i> Réessayer
        </button>
    `;
    container.insertBefore(errorDiv, container.firstChild);
}

// Rendre les fonctions disponibles globalement
window.selectRoundType = selectRoundType;
window.configureRoundType = configureRoundType;
window.loadRoundTypes = loadRoundTypes; 