// Attendre que le DOM soit chargé
document.addEventListener('DOMContentLoaded', () => {
    // Initialisation de la page
    console.log('Page d\'accueil chargée');

    // Ajouter des effets de transition aux cartes du menu
    const menuItems = document.querySelectorAll('.menu-item');
    
    menuItems.forEach(item => {
        // Ajouter un effet de survol
        item.addEventListener('mouseenter', () => {
            item.style.transform = 'translateY(-5px)';
        });

        item.addEventListener('mouseleave', () => {
            item.style.transform = 'translateY(0)';
        });

        // Ajouter un effet de clic
        item.addEventListener('click', () => {
            item.style.transform = 'scale(0.95)';
            setTimeout(() => {
                item.style.transform = 'scale(1)';
            }, 100);
        });
    });
}); 