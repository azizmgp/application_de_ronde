// Fonction pour injecter la barre de navigation
function injectNavBar() {
    // Détecter si on est sur la page d'accueil (plusieurs possibilités de nom de fichier)
    const currentPath = window.location.pathname.toLowerCase();
    if (currentPath.includes('page_accueil.html') || 
        currentPath.endsWith('/') || 
        currentPath.endsWith('index.html')) {
        document.body.classList.add('page-accueil');
        return;
    }
    // Ne pas injecter si la page a déjà la barre verte (ex: synchronisation.html)
    if (document.querySelector('.top-green-bar')) {
        return;
    }

    const nav = document.createElement('nav');
    nav.className = 'nav-bar';
    
    const buttonsDiv = document.createElement('div');
    buttonsDiv.className = 'nav-buttons';
    
    // Bouton retour
    const backButton = document.createElement('button');
    backButton.className = 'nav-button';
    backButton.innerHTML = `
        <span class="icon">←</span>
        <span class="text">Retour</span>
    `;
    backButton.onclick = () => window.history.back();
    
    // Bouton accueil
    const homeButton = document.createElement('a');
    homeButton.className = 'nav-button';
    homeButton.href = 'page_accueil.html';
    homeButton.innerHTML = `
        <span class="icon">🏠</span>
        <span class="text">Accueil</span>
    `;
    
    // Ajouter les boutons à la barre de navigation
    buttonsDiv.appendChild(backButton);
    buttonsDiv.appendChild(homeButton);
    nav.appendChild(buttonsDiv);
    
    // Insérer la barre de navigation au début du body
    document.body.insertBefore(nav, document.body.firstChild);
    
    // Ajouter la classe container au premier div s'il n'en a pas
    const firstDiv = document.querySelector('body > div');
    if (firstDiv && !firstDiv.classList.contains('container')) {
        firstDiv.classList.add('container');
    }
}

// Exécuter quand le DOM est chargé
document.addEventListener('DOMContentLoaded', injectNavBar); 