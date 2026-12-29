export const account: typeof import('../en/account').account = {
	title: 'Backup e sincronização',
	settingsBack: 'Ajustes',
	shortStatus: {
		signedOut: 'Não conectado',
		ended: 'Sessão encerrada pelo dono',
		backedUp: 'Salvo no backup',
		syncing: 'Fazendo backup…',
		offline: 'Sem sinal',
		offlineWaiting: (count) =>
			count === 1 ? 'Sem sinal, 1 alteração pendente' : `Sem sinal, ${count} alterações pendentes`,
		failed: 'Sem conexão com o servidor',
		waiting: (count) => (count === 1 ? '1 alteração pendente' : `${count} alterações pendentes`),
		refused: (count) =>
			count === 1 ? '1 item não pôde ser salvo' : `${count} itens não puderam ser salvos`,
	},
	intro:
		'Tudo fica salvo só neste celular. Entre com um código para fazer backup e usar em outro celular. Os códigos vêm de quem administra este app.',
	iosNote:
		'Adicione o gymdrn à Tela de Início e entre por lá. O app instalado guarda seus próprios dados, e cada código funciona uma vez.',
	endedNotice: 'A sessão deste celular foi encerrada. Seus treinos continuam aqui.',
	codeLabel: 'Código de convite',
	signIn: 'Entrar',
	signingIn: 'Entrando…',
	errors: {
		code: 'Esse código não funcionou. Peça um novo ao dono do app.',
		tooMany: 'Muitas tentativas. Espere 15 minutos e tente de novo.',
		offline: 'Sem sinal. Seu código continua aqui — tente de novo quando o sinal voltar.',
		otherAccount: 'Este celular tem treinos de outra pessoa. Peça um código para essa pessoa.',
		failed: 'Algo deu errado no servidor. Tente de novo em instantes.',
	},
	syncStatus: {
		backedUp: 'Tudo salvo no backup',
		syncing: 'Fazendo backup…',
		offline: 'Sem sinal. Vamos tentar de novo quando o sinal voltar.',
		offlineWaiting: (count) =>
			count === 1
				? 'Sem sinal. 1 alteração está salva neste celular e sobe quando o sinal voltar.'
				: `Sem sinal. ${count} alterações estão salvas neste celular e sobem quando o sinal voltar.`,
		failed: 'Sem conexão com o servidor. Tentando de novo em breve.',
		failedWaiting: (count) =>
			count === 1
				? 'Sem conexão com o servidor. 1 alteração está salva neste celular. Tentando de novo em breve.'
				: `Sem conexão com o servidor. ${count} alterações estão salvas neste celular. Tentando de novo em breve.`,
		waiting: (count) =>
			count === 1
				? '1 alteração está salva neste celular e sobe em breve.'
				: `${count} alterações estão salvas neste celular e sobem em breve.`,
		underWay: 'Todo o resto está salvo no backup. O treino em andamento sobe quando você terminar.',
		refused: (count) =>
			count === 1
				? '1 item não pôde ser salvo no backup. Ele continua neste celular.'
				: `${count} itens não puderam ser salvos no backup. Eles continuam neste celular.`,
	},
	lastSynced: (when) => `Último backup ${when}`,
	backUpNow: 'Fazer backup agora',
	peopleLink: 'Pessoas e celulares',
	signOut: 'Sair da conta',
	signOutSheet: {
		title: 'Sair da conta neste celular?',
		text: 'Seus treinos continuam neste celular. Os novos não vão para o backup, e entrar de novo precisa de outro código.',
		waiting: (count) =>
			count === 1
				? '1 alteração ainda não está no backup.'
				: `${count} alterações ainda não estão no backup.`,
		confirm: 'Sair da conta',
		cancel: 'Cancelar',
	},
	peopleTitle: 'Pessoas e celulares',
	you: 'Você',
	thisPhone: 'Este celular',
	lastSeen: (when) => `Visto por último ${when}`,
	noPhones: 'Nenhum celular ainda',
	codeUntil: (date) => `Código sem uso válido até ${date}`,
	newCode: 'Novo código',
	endSession: 'Encerrar sessão',
	endSessionLabel: (phone) => `Encerrar sessão em ${phone}`,
	notOwner: 'Só o dono deste app pode gerenciar pessoas e celulares.',
	loadFailed: 'Não foi possível carregar pessoas e celulares.',
	offline: 'Sem sinal. Conecte-se à internet para gerenciar pessoas e celulares.',
	retry: 'Tentar de novo',
	endSheet: {
		title: 'Encerrar esta sessão?',
		text: (phone) => `${phone} deixa de fazer backup. Os treinos continuam nele.`,
		confirm: 'Encerrar sessão',
		cancel: 'Cancelar',
	},
	invite: 'Convidar alguém',
	inviteSheet: {
		title: 'Convidar alguém',
		nameLabel: 'Nome',
		nameRequired: 'Digite um nome para gerar um código.',
		makeCode: 'Gerar código',
		making: 'Gerando código…',
		cancel: 'Cancelar',
	},
	codeSheet: {
		title: (name) => `Código para ${name}`,
		worksUntil: (date) => `Funciona uma vez, até ${date}.`,
		shownOnce: 'Ele não será mostrado de novo.',
		share: 'Compartilhar',
		copy: 'Copiar',
		copied: 'Copiado',
		close: 'Fechar',
		copyFailed: 'Não foi possível copiar. Selecione o código e copie.',
	},
	actionErrors: {
		offline: 'Sem sinal. Tente de novo quando o sinal voltar.',
		forbidden: 'Só o dono deste app pode fazer isso.',
		missing: 'Esta pessoa não está mais aqui.',
		failed: 'Algo deu errado. Tente de novo.',
		invalid: 'Confira o que você digitou e tente de novo.',
	},
};
