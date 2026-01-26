const express = require('express');
const multer = require('multer');
const fs = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid'); // Utiliser UUID pour générer des identifiants uniques

const app = express();
const upload = multer({ dest: path.join(__dirname, 'data', 'temp') });
const dataFile = path.join(__dirname, 'data', 'typesRonde.json');
const typesRondeDir = path.join(__dirname, 'data', 'type_de_ronde');

// Assurez-vous que le dossier "type_de_ronde" existe
if (!fs.existsSync(typesRondeDir)) {
    fs.mkdirSync(typesRondeDir, { recursive: true });
}

// Charger les types de ronde existants
let typesRonde = [];
if (fs.existsSync(dataFile)) {
    typesRonde = JSON.parse(fs.readFileSync(dataFile));
}

// Endpoint pour sauvegarder un type de ronde
app.post('/save-type-ronde', upload.single('file'), (req, res) => {
    const { name, description } = req.body;
    const tempFilePath = req.file.path;
    const uniqueId = uuidv4(); // Générer un identifiant unique
    const fileExtension = path.extname(req.file.originalname);
    const filePath = path.join(typesRondeDir, `${name}_${uniqueId}${fileExtension}`);

    try {
        // Déplacer le fichier vers le dossier définitif
        fs.renameSync(tempFilePath, filePath);

        const newType = { id: uniqueId, name, description, filePath };
        typesRonde.push(newType);

        fs.writeFileSync(dataFile, JSON.stringify(typesRonde, null, 2));
        res.status(200).send('Type de ronde ajouté.');
    } catch (error) {
        console.error('Erreur lors de la sauvegarde du type de ronde:', error);
        res.status(500).send('Erreur lors de la sauvegarde du type de ronde.');
    }
});

// Endpoint pour récupérer les types de ronde
app.get('/get-types-ronde', (req, res) => {
    res.json(typesRonde);
});

// Servir les fichiers statiques du dossier "data"
app.use('/data', express.static(path.join(__dirname, 'data')));

app.listen(3000, () => {
    console.log('Serveur démarré sur http://localhost:3000');
});
