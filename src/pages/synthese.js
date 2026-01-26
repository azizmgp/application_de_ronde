// ... existing code ...
// Après récupération des données de la ronde (rondeData)
if (rondeData.etapes && rondeData.etapes.length > 0) {
    const etapesContainer = document.getElementById('etapes-container');
    etapesContainer.innerHTML = '';
    rondeData.etapes.forEach(etape => {
        const div = document.createElement('div');
        div.className = 'etape';
        div.innerHTML = `<h3>Étape ${etape.numero || ''} : ${etape.titre || ''}</h3>
            <p>Image : ${etape.image || 'Aucune'}</p>
            <p>Image équipement : ${etape.image3d || 'Aucune'}</p>
            <p>Questions : ${(etape.questions && etape.questions.length) ? etape.questions.join(', ') : 'Aucune'}</p>
            <p>Niveaux : ${(etape.niveaux && etape.niveaux.length) ? etape.niveaux.join(', ') : 'Aucun'}</p>`;
        etapesContainer.appendChild(div);
    });
} else {
    document.getElementById('etapes-container').innerHTML = '<p>Aucune étape trouvée pour cette ronde.</p>';
}
// ... existing code ... 