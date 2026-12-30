const numberFormat = new Intl.NumberFormat('pt-BR');
const fmt = (count: number) => numberFormat.format(count);

export const importMessages: typeof import('../en/import').importMessages = {
	title: 'Importar do Hevy',
	settingsBack: 'Ajustes',
	intro:
		'Traga seus treinos antigos para cá, assim seus últimos números, gráficos e recordes já ficam prontos.',
	howToTitle: 'Pegue o arquivo no Hevy',
	steps: [
		'Perfil e depois Configurações',
		'Exportar e importar dados',
		'Exportar dados e depois Exportar treinos',
	],
	chooseFile: 'Escolher arquivo',
	chooseAnother: 'Escolher outro arquivo',
	reassurance: 'Você vê tudo antes de salvar. Funciona sem sinal.',
	errors: {
		notHevy:
			'Este não é um arquivo de treinos do Hevy. No Hevy, escolha Exportar treinos, não Exportar medidas. Nada foi salvo.',
		empty: 'Este arquivo não tem treinos para importar. Nada foi salvo.',
		date: 'Não conseguimos ler as datas deste arquivo. Coloque o Hevy em inglês ou português e exporte de novo. Nada foi salvo.',
		broken: 'Este arquivo está danificado ou incompleto. Exporte de novo no Hevy. Nada foi salvo.',
		openFailed: 'Não foi possível abrir este arquivo. Tente de novo. Nada foi salvo.',
	},
	reviewTitle: 'Confira a importação',
	formatCount: fmt,
	workoutsLabel: (count) => (count === 1 ? 'treino' : 'treinos'),
	setsLabel: (count) => (count === 1 ? 'série' : 'séries'),
	exercisesLabel: (count) => (count === 1 ? 'exercício' : 'exercícios'),
	alreadyInApp: (count) =>
		count === 1
			? '1 treino deste arquivo já está no gymdrn.'
			: `${fmt(count)} treinos deste arquivo já estão no gymdrn.`,
	groups: {
		own: {
			title: (count) => `Adicionados como seus exercícios · ${fmt(count)}`,
			hint: 'Não achamos um par certo na biblioteca. Toque em um para escolher.',
		},
		matched: {
			title: (count) => `Vinculados à biblioteca · ${fmt(count)}`,
			hint: 'Toque se algum estiver errado.',
		},
		alreadyOwn: {
			title: (count) => `Já são seus exercícios · ${fmt(count)}`,
			hint: 'Toque se algum estiver errado.',
		},
	},
	yourOwn: 'Seu exercício',
	sameName: 'Mesmo nome no Hevy',
	hevyName: (name) => `Hevy: ${name}`,
	setCount: (count) => (count === 1 ? '1 série' : `${fmt(count)} séries`),
	showAll: (count) => `Mostrar todos (${fmt(count)})`,
	someStays: 'Alguns detalhes ficam no Hevy. Eles estão listados no final.',
	staysTitle: 'Fica no Hevy',
	left: {
		warmups: (count) =>
			count === 1 ? '1 série de aquecimento' : `${fmt(count)} séries de aquecimento`,
		notes: (count) =>
			count === 1 ? '1 anotação de exercício' : `${fmt(count)} anotações de exercício`,
		descriptions: (count) =>
			count === 1 ? '1 descrição de treino' : `${fmt(count)} descrições de treino`,
		supersets: (count) =>
			count === 1
				? 'Bi-set em 1 exercício. As séries são mantidas.'
				: `Bi-sets em ${fmt(count)} exercícios. As séries são mantidas.`,
		efforts: (count) =>
			count === 1
				? 'O esforço (RPE) de 1 série. A série é mantida.'
				: `O esforço (RPE) de ${fmt(count)} séries. As séries são mantidas.`,
		distances: (count) =>
			count === 1
				? 'A distância de 1 série. A série é mantida.'
				: `A distância de ${fmt(count)} séries. As séries são mantidas.`,
		sets: (count) =>
			count === 1
				? '1 série sem repetições ou tempo'
				: `${fmt(count)} séries sem repetições ou tempo`,
		weights: (count) =>
			count === 1
				? 'O peso de 1 série por tempo. O tempo é mantido.'
				: `O peso de ${fmt(count)} séries por tempo. O tempo é mantido.`,
		times: (count) =>
			count === 1
				? 'O tempo de 1 série com repetições. As repetições são mantidas.'
				: `O tempo de ${fmt(count)} séries com repetições. As repetições são mantidas.`,
	},
	cantUndo: 'Uma importação não pode ser desfeita.',
	importButton: (count) => (count === 1 ? 'Importar 1 treino' : `Importar ${fmt(count)} treinos`),
	importing: 'Importando…',
	saveFailed:
		'Não foi possível salvar a importação. Nada foi adicionado. Confira o espaço livre neste celular e tente de novo.',
	sheet: {
		setsInHevy: (count) => (count === 1 ? '1 série no Hevy' : `${fmt(count)} séries no Hevy`),
		keepOwn: 'Manter como meu exercício',
		keepOwnHint: 'Mesmo nome do Hevy',
		searchLibrary: 'Buscar na biblioteca',
		searchLabel: 'Buscar exercícios',
		moreResults: 'Digite mais para ver outros.',
		noResults: 'Nenhum exercício encontrado.',
		back: 'Voltar',
		done: 'Pronto',
	},
	doneTitle: (count) => (count === 1 ? '1 treino adicionado' : `${fmt(count)} treinos adicionados`),
	savedOnPhone: 'Eles estão salvos neste celular.',
	backupCatchesUp: 'Seu backup atualiza quando tiver sinal.',
	seeHistory: 'Ver histórico',
	nothingNewTitle: 'Nada novo',
	allAlreadyIn: (count) =>
		count === 1
			? 'O treino deste arquivo já está no gymdrn. Nada foi alterado.'
			: `Todos os ${fmt(count)} treinos deste arquivo já estão no gymdrn. Nada foi alterado.`,
};
