// Attendre que le DOM soit chargé
document.addEventListener('DOMContentLoaded', () => {
    // Nettoyage du localStorage : suppression des anciens IDs string de type de ronde
    const cleanTypeIds = (arr) => Array.isArray(arr) ? arr.map(id => (id === '*' ? '*' : parseInt(id))).filter(id => id === '*' || (!isNaN(id) && typeof id === 'number')) : [];
    try {
        let rondeTypes = JSON.parse(localStorage.getItem('ronde_types') || '[]');
        rondeTypes = cleanTypeIds(rondeTypes);
        localStorage.setItem('ronde_types', JSON.stringify(rondeTypes));
        // Nettoyer aussi les autres clés si besoin
        ['rondeActuelleTypeId', 'rondeActuelleType'].forEach(key => {
            let val = localStorage.getItem(key);
            if (val && typeof val === 'string' && val.startsWith('type_')) {
                localStorage.removeItem(key);
            }
        });
    } catch (e) {
        console.warn('Nettoyage localStorage échoué:', e);
    }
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
