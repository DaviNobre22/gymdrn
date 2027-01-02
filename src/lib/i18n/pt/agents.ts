export const agents: typeof import('../en/agents').agents = {
	title: 'Agentes de IA',
	back: 'Ajustes',
	empty:
		'Conecte o Claude ou o ChatGPT e pergunte sobre seus treinos, ou peça uma rotina nova. Ele vê suas rotinas e seus treinos.',
	connect: 'Conectar um agente',
	hint: 'Toque em um agente para desconectar.',
	connected: (day) => `Conectado ${day}`,
	used: (day) => `Último uso ${day}`,
	unused: 'Ainda não usado',
	readOnly: 'Só pode ver. Para ele poder mudar suas rotinas, desconecte e conecte de novo.',
	signIn:
		'Os agentes veem o que está no backup. Por isso, ative o backup e a sincronização primeiro.',
	signInLink: 'Backup e sincronização',
	loadFailed: 'Não foi possível carregar seus agentes.',
	offline: 'Sem sinal. Conecte-se à internet para ver seus agentes.',
	retry: 'Tentar de novo',
	waiting: (app) => `Aprovado. Esperando o ${app} terminar no navegador.`,
	unfinished: (app) =>
		`O ${app} não terminou. Abra de novo a página com o número ou conecte mais uma vez.`,
	arrived: (app) => `O ${app} está conectado.`,
	addressIntro:
		'No Claude ou no ChatGPT, adicione um conector personalizado com este endereço. Uma página abre e mostra um número.',
	address: 'Endereço',
	copy: 'Copiar',
	copied: 'Copiado',
	copyFailed: 'Não foi possível copiar. Selecione o endereço e copie.',
	number: 'Número da página',
	next: 'Continuar',
	checking: 'Conferindo…',
	warning:
		'Só digite o número de uma página que você mesmo abriu agora. Se alguém enviou o número para você, não use: essa pessoa veria seus treinos e poderia mudar suas rotinas.',
	approval: {
		title: (app) => `O ${app} quer se conectar`,
		routines: 'Ver suas rotinas',
		workouts: 'Ver seus treinos e recordes',
		changes: 'Criar e mudar suas rotinas, sem perguntar antes. Você pode desfazer no app',
		never: 'Ele não pode apagar rotinas nem mudar seus treinos',
		privacy: (app, maker) =>
			`O que ele lê vai para o ${app}, feito pela ${maker}. Você pode desconectar quando quiser.`,
		approve: 'Aprovar',
		refuse: 'Não conectar',
	},
	disconnectSheet: {
		title: (app) => `Desconectar o ${app}?`,
		text: 'Ele deixa de ver seus treinos na hora. Para usar de novo, conecte outra vez.',
		confirm: 'Desconectar',
		cancel: 'Cancelar',
	},
	errors: {
		short: 'Digite os 6 números da página.',
		code: 'Esse número não funcionou. Confira ou gere outro na página.',
		missing: 'Esse número venceu. Gere outro na página.',
		tooMany: 'Tentativas demais. Espere 15 minutos e tente de novo.',
		offline: 'Sem sinal. Tente de novo quando o sinal voltar.',
		failed: 'Algo deu errado. Tente de novo.',
	},
};
