'use client';

import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { toast, Toaster } from 'react-hot-toast';
import { useDebounce } from 'use-debounce';
import { 
  Code, 
  Search, 
  Send, 
  Bot, 
  User, 
  Folder, 
  BarChart3,
  Settings,
  CheckCircle,
  XCircle,
  Zap,
  FileText,
  GitBranch,
  Brain,
  Sparkles,
  ChevronDown,
  Filter,
  Clock,
  TrendingUp
} from 'lucide-react';
import { PrismLight as SyntaxHighlighter } from 'react-syntax-highlighter';
import { vscDarkPlus } from 'react-syntax-highlighter/dist/cjs/styles/prism';

// Import languages
import javascript from 'react-syntax-highlighter/dist/cjs/languages/prism/javascript';
import typescript from 'react-syntax-highlighter/dist/cjs/languages/prism/typescript';
import python from 'react-syntax-highlighter/dist/cjs/languages/prism/python';
import java from 'react-syntax-highlighter/dist/cjs/languages/prism/java';
import cpp from 'react-syntax-highlighter/dist/cjs/languages/prism/cpp';
import css from 'react-syntax-highlighter/dist/cjs/languages/prism/css';

// Register languages
SyntaxHighlighter.registerLanguage('javascript', javascript);
SyntaxHighlighter.registerLanguage('typescript', typescript);
SyntaxHighlighter.registerLanguage('python', python);
SyntaxHighlighter.registerLanguage('java', java);
SyntaxHighlighter.registerLanguage('cpp', cpp);
SyntaxHighlighter.registerLanguage('css', css);

interface Message {
  id: string;
  type: 'user' | 'assistant' | 'status' | 'error';
  content: string;
  timestamp: string;
  searchResults?: SearchResult[];
  metadata?: any;
}

interface SearchResult {
  id: string;
  file_path: string;
  content: string;
  start_line: number;
  end_line: number;
  chunk_type: string;
  language: string;
  relevance_score: number;
  complexity_score: number;
  exports: string[];
  snippet: string;
}

interface SystemHealth {
  status: string;
  ollama_available: boolean;
  models: string[];
  best_model: string;
  indexed_chunks: number;
  stats: any;
}

interface Filters {
  language: string[];
  chunk_type: string[];
  min_complexity: number;
  max_complexity: number;
  file_pattern: string;
}

export default function ContributoApp() {
  const [repoPath, setRepoPath] = useState('');
  const [repoName, setRepoName] = useState('');
  const [isIndexing, setIsIndexing] = useState(false);
  const [systemHealth, setSystemHealth] = useState<SystemHealth | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [inputMessage, setInputMessage] = useState('');
  const [isConnected, setIsConnected] = useState(false);
  const [selectedModel, setSelectedModel] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [filters, setFilters] = useState<Filters>({
    language: [],
    chunk_type: [],
    min_complexity: 0,
    max_complexity: 10,
    file_pattern: ''
  });
  const [activeTab, setActiveTab] = useState<'chat' | 'analytics' | 'settings'>('chat');

  const [debouncedRepoPath] = useDebounce(repoPath, 500);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  };

  useEffect(scrollToBottom, [messages]);

  // Check system health on mount
  useEffect(() => {
    checkSystemHealth();
    const interval = setInterval(checkSystemHealth, 30000); // Check every 30s
    return () => clearInterval(interval);
  }, []);

  // Auto-detect repo name from path
  useEffect(() => {
    if (debouncedRepoPath) {
      const pathParts = debouncedRepoPath.split(/[/\\]/);
      const detectedName = pathParts[pathParts.length - 1] || 'Unknown Repository';
      setRepoName(detectedName);
    }
  }, [debouncedRepoPath]);

  const checkSystemHealth = async () => {
    try {
      const response = await fetch('/api/health');
      const data = await response.json();
      setSystemHealth(data);
      
      if (data.best_model && !selectedModel) {
        setSelectedModel(data.best_model);
      }
    } catch (error) {
      console.error('Health check failed:', error);
    }
  };

  const connectWebSocket = (repoId: string = 'default') => {
    if (wsRef.current) {
      wsRef.current.close();
    }

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws/chat/${repoId}`;
    
    wsRef.current = new WebSocket(wsUrl);
    
    wsRef.current.onopen = () => {
      setIsConnected(true);
      console.log('WebSocket connected');
    };

    wsRef.current.onmessage = (event) => {
      const data = JSON.parse(event.data);
      
      if (data.type === 'status') {
        setMessages(prev => [...prev, {
          id: Date.now().toString(),
          type: 'status',
          content: data.message,
          timestamp: new Date().toISOString()
        }]);
      } else if (data.type === 'response') {
        setMessages(prev => {
          const filtered = prev.filter(msg => msg.type !== 'status');
          return [...filtered, {
            id: Date.now().toString(),
            type: 'assistant',
            content: data.message,
            timestamp: new Date().toISOString(),
            searchResults: data.search_results,
            metadata: data.metadata
          }];
        });
      } else if (data.type === 'error') {
        setMessages(prev => [...prev, {
          id: Date.now().toString(),
          type: 'error',
          content: data.message,
          timestamp: new Date().toISOString()
        }]);
      }
    };

    wsRef.current.onclose = () => {
      setIsConnected(false);
      console.log('WebSocket disconnected');
    };

    wsRef.current.onerror = (error) => {
      console.error('WebSocket error:', error);
      setIsConnected(false);
    };
  };

  useEffect(() => {
    if (systemHealth?.indexed_chunks && systemHealth.indexed_chunks > 0) {
      connectWebSocket();
    }

    return () => {
      if (wsRef.current) {
        wsRef.current.close();
      }
    };
  }, [systemHealth?.indexed_chunks]);

  const handleIndex = async () => {
    if (!repoPath.trim()) {
      toast.error('Please enter a repository path');
      return;
    }

    setIsIndexing(true);
    const loadingToast = toast.loading('Indexing repository...');

    try {
      const response = await fetch('/api/repositories/index', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          repo_path: repoPath,
          repo_name: repoName 
        })
      });

      const data = await response.json();
      
      if (response.ok) {
        toast.success(`Repository indexed! Found ${data.stats?.total_chunks || 0} code chunks`, {
          id: loadingToast
        });
        
        // Add welcome message
        setMessages([{
          id: Date.now().toString(),
          type: 'assistant',
          content: `🎉 **Welcome to ${repoName}!**

I've successfully analyzed your codebase and found:
- **${data.stats?.total_files || 0}** files
- **${data.stats?.total_chunks || 0}** code chunks  
- **${Object.keys(data.stats?.languages || {}).length}** programming languages
- **Average complexity:** ${data.stats?.avg_complexity?.toFixed(1) || 0}/10

**What can I help you with?**
- Understand how specific features work
- Find examples of patterns or implementations  
- Get guidance for contributing new features
- Learn about the codebase architecture
- Debug issues or optimize code

Just ask me anything about your code! 🚀`,
          timestamp: new Date().toISOString()
        }]);
        
        await checkSystemHealth(); // Refresh health status
      } else {
        throw new Error(data.detail || 'Failed to index repository');
      }
    } catch (error: any) {
      toast.error(`Indexing failed: ${error.message}`, { id: loadingToast });
    } finally {
      setIsIndexing(false);
    }
  };

  const handleSendMessage = () => {
    if (!inputMessage.trim() || !isConnected) return;

    const userMessage: Message = {
      id: Date.now().toString(),
      type: 'user',
      content: inputMessage,
      timestamp: new Date().toISOString()
    };

    setMessages(prev => [...prev, userMessage]);

    // Send to WebSocket
    wsRef.current?.send(JSON.stringify({
      query: inputMessage,
      model: selectedModel,
      filters: filters
    }));

    setInputMessage('');
    inputRef.current?.focus();
  };

  const handleKeyPress = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSendMessage();
    }
  };

  const formatMessageContent = (content: string) => {
    const codeBlockRegex = /```(\w+)?\n([\s\S]*?)```/g;
    const parts = [];
    let lastIndex = 0;
    let match;

    while ((match = codeBlockRegex.exec(content)) !== null) {
      // Add text before code block
      if (match.index > lastIndex) {
        const textContent = content.slice(lastIndex, match.index);
        parts.push(
          <div key={`text-${lastIndex}`} className="whitespace-pre-wrap">
            {textContent}
          </div>
        );
      }

      // Add code block
      const language = match[1] || 'text';
      const code = match[2];
      parts.push(
        <div key={`code-${match.index}`} className="my-4 rounded-lg overflow-hidden">
          <SyntaxHighlighter
            language={language.toLowerCase()}
            style={vscDarkPlus}
            customStyle={{
              margin: 0,
              borderRadius: '0.5rem',
              fontSize: '0.875rem'
            }}
          >
            {code}
          </SyntaxHighlighter>
        </div>
      );

      lastIndex = match.index + match[0].length;
    }

    // Add remaining text
    if (lastIndex < content.length) {
      parts.push(
        <div key={`text-${lastIndex}`} className="whitespace-pre-wrap">
          {content.slice(lastIndex)}
        </div>
      );
    }

    return parts.length > 0 ? parts : content;
  };

  const renderSearchResults = (results: SearchResult[]) => {
    if (!results?.length) return null;

    return (
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        className="mt-4 space-y-3"
      >
        <div className="flex items-center gap-2 text-sm font-medium text-gray-600 dark:text-gray-400">
          <Search className="w-4 h-4" />
          {results.length} relevant code sections found
        </div>
        
        {results.slice(0, 3).map((result, idx) => (
          <motion.div
            key={result.id}
            initial={{ opacity: 0, x: -10 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ delay: idx * 0.1 }}
            className="bg-gray-50 dark:bg-gray-800 rounded-lg p-4 border-l-4 border-primary-500"
          >
            <div className="flex items-center justify-between mb-2">
              <div className="flex items-center gap-2">
                <FileText className="w-4 h-4 text-primary-600" />
                <code className="text-sm font-mono text-primary-700 dark:text-primary-300">
                  {result.file_path}
                </code>
                <span className="text-xs px-2 py-1 bg-green-100 dark:bg-green-900 text-green-700 dark:text-green-300 rounded">
                  {result.chunk_type}
                </span>
              </div>
            </div>
            
            <div className="text-sm text-gray-600 dark:text-gray-300 mb-2">
              {result.exports.length > 0 && (
                <div className="flex items-center gap-2 mb-1">
                  <span className="font-medium">Exports:</span>
                  <span className="font-mono text-xs">
                    {result.exports.slice(0, 3).join(', ')}
                    {result.exports.length > 3 && ` +${result.exports.length - 3} more`}
                  </span>
                </div>
              )}
              <div className="bg-gray-100 dark:bg-gray-900 rounded p-2 font-mono text-xs overflow-x-auto">
                {result.snippet}
              </div>
            </div>
            
            <div className="flex items-center gap-4 text-xs text-gray-500">
              <span>Relevance: {(result.relevance_score * 100).toFixed(0)}%</span>
              <span>Complexity: {result.complexity_score.toFixed(1)}/10</span>
            </div>
          </motion.div>
        ))}
      </motion.div>
    );
  };

  const renderMessage = (message: Message) => {
    const isUser = message.type === 'user';
    const isStatus = message.type === 'status';
    const isError = message.type === 'error';

    return (
      <motion.div
        key={message.id}
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        className={`flex ${isUser ? 'justify-end' : 'justify-start'} mb-4`}
      >
        <div className={`
          max-w-[85%] rounded-2xl px-4 py-3
          ${isUser 
            ? 'bg-gradient-to-r from-primary-500 to-primary-600 text-white ml-12' 
            : isStatus 
              ? 'bg-yellow-100 dark:bg-yellow-900 text-yellow-800 dark:text-yellow-200 mx-auto text-center text-sm'
              : isError
                ? 'bg-red-100 dark:bg-red-900 text-red-800 dark:text-red-200 mx-auto text-center'
                : 'bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 mr-12'
          }
        `}>
          {!isUser && !isStatus && !isError && (
            <div className="flex items-center gap-2 mb-2 text-primary-600 dark:text-primary-400">
              <Bot className="w-4 h-4" />
              <span className="font-medium">Contributo</span>
            </div>
          )}
          
          <div className={`${isUser ? 'text-white' : 'text-gray-800 dark:text-gray-200'}`}>
            {isStatus || isError ? (
              <div className="flex items-center gap-2">
                {isStatus && <div className="animate-spin w-4 h-4 border-2 border-yellow-600 border-t-transparent rounded-full" />}
                {isError && <XCircle className="w-4 h-4" />}
                {message.content}
              </div>
            ) : (
              formatMessageContent(message.content)
            )}
          </div>

          {message.searchResults && renderSearchResults(message.searchResults)}
          
          {message.metadata && (
            <div className="mt-3 pt-3 border-t border-gray-200 dark:border-gray-700 text-xs text-gray-500">
              <div className="flex items-center gap-4">
                <span>🔍 {message.metadata.total_results} results</span>
                <span>🗣️ {message.metadata.languages?.join(', ')}</span>
                <span>⚡ {message.metadata.model_used}</span>
              </div>
            </div>
          )}
        </div>
      </motion.div>
    );
  };

  const renderAnalytics = () => {
    if (!systemHealth?.stats) {
      return (
        <div className="text-center py-12 text-gray-500">
          <BarChart3 className="w-16 h-16 mx-auto mb-4 opacity-50" />
          <p>No analytics available. Index a repository first.</p>
        </div>
      );
    }

    const stats = systemHealth.stats;

    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            className="bg-gradient-to-br from-blue-500 to-blue-600 p-6 rounded-xl text-white"
          >
            <FileText className="w-8 h-8 mb-2" />
            <div className="text-2xl font-bold">{stats.total_files}</div>
            <div className="text-blue-100">Total Files</div>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.1 }}
            className="bg-gradient-to-br from-green-500 to-green-600 p-6 rounded-xl text-white"
          >
            <Code className="w-8 h-8 mb-2" />
            <div className="text-2xl font-bold">{stats.total_chunks}</div>
            <div className="text-green-100">Code Chunks</div>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.2 }}
            className="bg-gradient-to-br from-purple-500 to-purple-600 p-6 rounded-xl text-white"
          >
            <TrendingUp className="w-8 h-8 mb-2" />
            <div className="text-2xl font-bold">{stats.avg_complexity?.toFixed(1)}</div>
            <div className="text-purple-100">Avg Complexity</div>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.3 }}
            className="bg-gradient-to-br from-orange-500 to-orange-600 p-6 rounded-xl text-white"
          >
            <GitBranch className="w-8 h-8 mb-2" />
            <div className="text-2xl font-bold">{Object.keys(stats.languages || {}).length}</div>
            <div className="text-orange-100">Languages</div>
          </motion.div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <motion.div
            initial={{ opacity: 0, x: -20 }}
            animate={{ opacity: 1, x: 0 }}
            className="bg-white dark:bg-gray-800 p-6 rounded-xl border border-gray-200 dark:border-gray-700"
          >
            <h3 className="text-lg font-semibold mb-4 flex items-center gap-2">
              <Code className="w-5 h-5 text-primary-600" />
              Programming Languages
            </h3>
            <div className="space-y-3">
              {Object.entries(stats.languages || {}).map(([lang, count]) => (
                <div key={lang} className="flex items-center justify-between">
                  <span className="capitalize font-mono text-sm">{lang}</span>
                  <div className="flex items-center gap-2">
                    <div className="w-24 bg-gray-200 dark:bg-gray-700 rounded-full h-2">
                      <div 
                        className="bg-primary-500 h-2 rounded-full"
                        style={{ 
                          width: `${Math.min(100, (count / Math.max(...Object.values(stats.languages || {}))) * 100)}%` 
                        }}
                      />
                    </div>
                    <span className="text-sm text-gray-600 dark:text-gray-400 min-w-[2rem]">
                      {count}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, x: 20 }}
            animate={{ opacity: 1, x: 0 }}
            className="bg-white dark:bg-gray-800 p-6 rounded-xl border border-gray-200 dark:border-gray-700"
          >
            <h3 className="text-lg font-semibold mb-4 flex items-center gap-2">
              <Brain className="w-5 h-5 text-secondary-600" />
              Code Structure
            </h3>
            <div className="space-y-3">
              {Object.entries(stats.chunk_types || {}).map(([type, count]) => (
                <div key={type} className="flex items-center justify-between">
                  <span className="capitalize text-sm">{type}</span>
                  <div className="flex items-center gap-2">
                    <div className="w-24 bg-gray-200 dark:bg-gray-700 rounded-full h-2">
                      <div 
                        className="bg-secondary-500 h-2 rounded-full"
                        style={{ 
                          width: `${Math.min(100, (count / Math.max(...Object.values(stats.chunk_types || {}))) * 100)}%` 
                        }}
                      />
                    </div>
                    <span className="text-sm text-gray-600 dark:text-gray-400 min-w-[2rem]">
                      {count}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </motion.div>
        </div>

        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="bg-gradient-to-r from-primary-50 to-secondary-50 dark:from-gray-800 dark:to-gray-700 p-6 rounded-xl"
        >
          <h3 className="text-lg font-semibold mb-4 flex items-center gap-2">
            <Clock className="w-5 h-5 text-accent-600" />
            Last Updated
          </h3>
          <p className="text-gray-600 dark:text-gray-300">
            {new Date(stats.last_updated).toLocaleString()}
          </p>
        </motion.div>
      </div>
    );
  };

  const renderFilters = () => (
    <motion.div
      initial={{ opacity: 0, height: 0 }}
      animate={{ opacity: 1, height: 'auto' }}
      exit={{ opacity: 0, height: 0 }}
      className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg p-4 mb-4"
    >
      <h3 className="font-medium mb-4 flex items-center gap-2">
        <Filter className="w-4 h-4" />
        Search Filters
      </h3>
      
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        <div>
          <label className="block text-sm font-medium mb-2">Languages</label>
          <select 
            multiple 
            className="w-full p-2 border rounded-md text-sm"
            value={filters.language}
            onChange={(e) => setFilters(prev => ({
              ...prev,
              language: Array.from(e.target.selectedOptions, option => option.value)
            }))}
          >
            {systemHealth?.stats?.languages && Object.keys(systemHealth.stats.languages).map(lang => (
              <option key={lang} value={lang}>{lang}</option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-sm font-medium mb-2">Code Types</label>
          <select 
            multiple 
            className="w-full p-2 border rounded-md text-sm"
            value={filters.chunk_type}
            onChange={(e) => setFilters(prev => ({
              ...prev,
              chunk_type: Array.from(e.target.selectedOptions, option => option.value)
            }))}
          >
            <option value="function">Functions</option>
            <option value="class">Classes</option>
            <option value="component">Components</option>
            <option value="interface">Interfaces</option>
            <option value="other">Other</option>
          </select>
        </div>

        <div>
          <label className="block text-sm font-medium mb-2">File Pattern</label>
          <input
            type="text"
            placeholder="*.py, components/*"
            className="w-full p-2 border rounded-md text-sm"
            value={filters.file_pattern}
            onChange={(e) => setFilters(prev => ({
              ...prev,
              file_pattern: e.target.value
            }))}
          />
        </div>
      </div>

      <div className="flex justify-end gap-2 mt-4">
        <button
          onClick={() => setFilters({
            language: [],
            chunk_type: [],
            min_complexity: 0,
            max_complexity: 10,
            file_pattern: ''
          })}
          className="px-3 py-1 text-sm text-gray-600 hover:text-gray-800"
        >
          Clear All
        </button>
      </div>
    </motion.div>
  );

  return (
    <div className="min-h-screen bg-gradient-mesh dark:bg-gradient-mesh-dark">
      <Toaster 
        position="top-right"
        toastOptions={{
          duration: 4000,
          style: {
            background: '#363636',
            color: '#fff',
          },
        }}
      />

      {/* Header */}
      <motion.header 
        initial={{ opacity: 0, y: -20 }}
        animate={{ opacity: 1, y: 0 }}
        className="bg-white/90 dark:bg-gray-900/90 backdrop-blur-lg border-b border-white/20 sticky top-0 z-50"
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
          <div className="flex items-center justify-between">
            <motion.div 
              className="flex items-center gap-3"
              whileHover={{ scale: 1.05 }}
            >
              <div className="bg-gradient-to-r from-primary-500 to-secondary-500 p-2 rounded-xl">
                <Code className="w-8 h-8 text-white" />
              </div>
              <div>
                <h1 className="text-2xl font-bold bg-gradient-to-r from-primary-600 to-secondary-600 bg-clip-text text-transparent">
                  Contributo
                </h1>
                <p className="text-sm text-gray-600 dark:text-gray-400">
                  AI-Powered Codebase Assistant
                </p>
              </div>
            </motion.div>

            <div className="flex items-center gap-4">
              <div className="flex items-center gap-2">
                <div className={`w-2 h-2 rounded-full ${
                  systemHealth?.ollama_available ? 'bg-green-500' : 'bg-red-500'
                }`} />
                <span className="text-sm text-gray-600 dark:text-gray-400">
                  {systemHealth?.ollama_available ? 'AI Online' : 'AI Offline'}
                </span>
              </div>

              {systemHealth?.indexed_chunks > 0 && (
                <div className="flex items-center gap-2 px-3 py-1 bg-primary-100 dark:bg-primary-900 rounded-full">
                  <Sparkles className="w-4 h-4 text-primary-600" />
                  <span className="text-sm text-primary-700 dark:text-primary-300">
                    {systemHealth.indexed_chunks} chunks indexed
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Navigation Tabs */}
          <nav className="flex space-x-8 mt-4">
            {['chat', 'analytics', 'settings'].map((tab) => (
              <button
                key={tab}
                onClick={() => setActiveTab(tab as any)}
                className={`pb-2 text-sm font-medium capitalize transition-colors border-b-2 ${
                  activeTab === tab
                    ? 'border-primary-500 text-primary-600 dark:text-primary-400'
                    : 'border-transparent text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200'
                }`}
              >
                {tab}
              </button>
            ))}
          </nav>
        </div>
      </motion.header>

      {/* Main Content */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <AnimatePresence mode="wait">
          {activeTab === 'chat' && (
            <motion.div
              key="chat"
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -20 }}
              className="grid grid-cols-1 lg:grid-cols-4 gap-8"
            >
              {/* Sidebar */}
              <div className="lg:col-span-1">
                <motion.div
                  initial={{ opacity: 0, x: -20 }}
                  animate={{ opacity: 1, x: 0 }}
                  className="bg-white/90 dark:bg-gray-800/90 backdrop-blur-lg rounded-2xl p-6 shadow-xl border border-white/20"
                >
                  <h2 className="text-lg font-semibold mb-4 flex items-center gap-2">
                    <Folder className="w-5 h-5 text-primary-600" />
                    Repository Setup
                  </h2>

                  <div className="space-y-4">
                    <div>
                      <label className="block text-sm font-medium mb-2">
                        Repository Path
                      </label>
                      <input
                        type="text"
                        value={repoPath}
                        onChange={(e) => setRepoPath(e.target.value)}
                        placeholder="/path/to/your/repository"
                        className="w-full p-3 border border-gray-200 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 focus:ring-2 focus:ring-primary-500 focus:border-transparent transition-all"
                        disabled={isIndexing}
                      />
                    </div>

                    <div>
                      <label className="block text-sm font-medium mb-2">
                        Repository Name
                      </label>
                      <input
                        type="text"
                        value={repoName}
                        onChange={(e) => setRepoName(e.target.value)}
                        placeholder="My Awesome Project"
                        className="w-full p-3 border border-gray-200 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 focus:ring-2 focus:ring-primary-500 focus:border-transparent transition-all"
                        disabled={isIndexing}
                      />
                    </div>

                    <motion.button
                      whileHover={{ scale: 1.02 }}
                      whileTap={{ scale: 0.98 }}
                      onClick={handleIndex}
                      disabled={isIndexing || !repoPath.trim()}
                      className="w-full bg-gradient-to-r from-primary-500 to-primary-600 hover:from-primary-600 hover:to-primary-700 text-white font-medium py-3 px-4 rounded-lg disabled:opacity-50 disabled:cursor-not-allowed transition-all duration-200 shadow-lg hover:shadow-glow"
                    >
                      {isIndexing ? (
                        <div className="flex items-center justify-center gap-2">
                          <div className="animate-spin w-4 h-4 border-2 border-white border-t-transparent rounded-full" />
                          Indexing...
                        </div>
                      ) : (
                        <div className="flex items-center justify-center gap-2">
                          <Zap className="w-4 h-4" />
                          Index Repository
                        </div>
                      )}
                    </motion.button>

                    {systemHealth?.models && systemHealth.models.length > 0 && (
                      <div>
                        <label className="block text-sm font-medium mb-2">
                          AI Model
                        </label>
                        <select
                          value={selectedModel}
                          onChange={(e) => setSelectedModel(e.target.value)}
                          className="w-full p-3 border border-gray-200 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 focus:ring-2 focus:ring-primary-500 focus:border-transparent"
                        >
                          {systemHealth.models.map(model => (
                            <option key={model} value={model}>
                              {model}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>

                  {/* Quick Tips */}
                  <div className="mt-6 p-4 bg-primary-50 dark:bg-primary-900/20 rounded-lg">
                    <h3 className="text-sm font-medium mb-2 text-primary-800 dark:text-primary-200">
                      💡 Quick Tips
                    </h3>
                    <ul className="text-xs text-primary-700 dark:text-primary-300 space-y-1">
                      <li>• Ask about specific functions or classes</li>
                      <li>• Request code examples and best practices</li>
                      <li>• Get help with architecture understanding</li>
                      <li>• Debug issues and optimization suggestions</li>
                    </ul>
                  </div>
                </motion.div>
              </div>

              {/* Chat Interface */}
              <div className="lg:col-span-3">
                <motion.div
                  initial={{ opacity: 0, x: 20 }}
                  animate={{ opacity: 1, x: 0 }}
                  className="bg-white/90 dark:bg-gray-800/90 backdrop-blur-lg rounded-2xl shadow-xl border border-white/20 h-[70vh] flex flex-col"
                >
                  {/* Chat Header */}
                  <div className="p-4 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Bot className="w-5 h-5 text-primary-600" />
                      <span className="font-medium">Chat with Contributo</span>
                    </div>
                    
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => setShowFilters(!showFilters)}
                        className="p-2 text-gray-500 hover:text-primary-600 transition-colors"
                      >
                        <Filter className="w-4 h-4" />
                      </button>
                      <div className={`w-2 h-2 rounded-full ${
                        isConnected ? 'bg-green-500' : 'bg-gray-400'
                      }`} />
                    </div>
                  </div>

                  {/* Filters */}
                  <AnimatePresence>
                    {showFilters && renderFilters()}
                  </AnimatePresence>

                  {/* Messages */}
                  <div className="flex-1 overflow-y-auto p-4">
                    {messages.length === 0 ? (
                      <div className="h-full flex items-center justify-center text-center">
                        <div>
                          <motion.div
                            animate={{ 
                              rotateY: [0, 360],
                            }}
                            transition={{ 
                              duration: 2,
                              repeat: Infinity,
                              ease: "easeInOut"
                            }}
                          >
                            <Brain className="w-16 h-16 mx-auto mb-4 text-primary-500 opacity-50" />
                          </motion.div>
                          <h3 className="text-lg font-medium text-gray-600 dark:text-gray-300 mb-2">
                            Welcome to Contributo!
                          </h3>
                          <p className="text-gray-500 dark:text-gray-400 max-w-md">
                            Index a repository to start exploring your codebase with AI assistance. 
                            I'll help you understand, navigate, and contribute to your code.
                          </p>
                        </div>
                      </div>
                    ) : (
                      <>
                        {messages.map(renderMessage)}
                        <div ref={messagesEndRef} />
                      </>
                    )}
                  </div>

                  {/* Input */}
                  <div className="p-4 border-t border-gray-200 dark:border-gray-700">
                    <div className="flex gap-3">
                      <div className="flex-1 relative">
                        <textarea
                          ref={inputRef}
                          value={inputMessage}
                          onChange={(e) => setInputMessage(e.target.value)}
                          onKeyPress={handleKeyPress}
                          placeholder={
                            systemHealth?.indexed_chunks > 0 
                              ? "Ask me about your codebase..." 
                              : "Index a repository first to start chatting"
                          }
                          disabled={!isConnected || !systemHealth?.indexed_chunks}
                          className="w-full p-3 pr-12 border border-gray-200 dark:border-gray-600 rounded-xl bg-white dark:bg-gray-700 focus:ring-2 focus:ring-primary-500 focus:border-transparent resize-none transition-all"
                          rows={1}
                          style={{ minHeight: '48px', maxHeight: '120px' }}
                        />
                      </div>
                      <motion.button
                        whileHover={{ scale: 1.05 }}
                        whileTap={{ scale: 0.95 }}
                        onClick={handleSendMessage}
                        disabled={!inputMessage.trim() || !isConnected}
                        className="bg-gradient-to-r from-primary-500 to-primary-600 hover:from-primary-600 hover:to-primary-700 text-white p-3 rounded-xl disabled:opacity-50 disabled:cursor-not-allowed transition-all shadow-lg hover:shadow-glow"
                      >
                        <Send className="w-5 h-5" />
                      </motion.button>
                    </div>
                  </div>
                </motion.div>
              </div>
            </motion.div>
          )}

          {activeTab === 'analytics' && (
            <motion.div
              key="analytics"
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -20 }}
            >
              {renderAnalytics()}
            </motion.div>
          )}

          {activeTab === 'settings' && (
            <motion.div
              key="settings"
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -20 }}
              className="bg-white/90 dark:bg-gray-800/90 backdrop-blur-lg rounded-2xl p-8 shadow-xl border border-white/20"
            >
              <h2 className="text-2xl font-bold mb-6 flex items-center gap-3">
                <Settings className="w-6 h-6 text-primary-600" />
                Settings & Configuration
              </h2>
              
              <div className="space-y-6">
                <div>
                  <h3 className="text-lg font-semibold mb-4">System Status</h3>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="p-4 bg-gray-50 dark:bg-gray-700 rounded-lg">
                      <div className="flex items-center gap-3">
                        {systemHealth?.ollama_available ? (
                          <CheckCircle className="w-5 h-5 text-green-500" />
                        ) : (
                          <XCircle className="w-5 h-5 text-red-500" />
                        )}
                        <div>
                          <p className="font-medium">Ollama AI Engine</p>
                          <p className="text-sm text-gray-600 dark:text-gray-400">
                            {systemHealth?.ollama_available ? 'Connected' : 'Disconnected'}
                          </p>
                        </div>
                      </div>
                    </div>
                    
                    <div className="p-4 bg-gray-50 dark:bg-gray-700 rounded-lg">
                      <div className="flex items-center gap-3">
                        <Code className="w-5 h-5 text-blue-500" />
                        <div>
                          <p className="font-medium">Available Models</p>
                          <p className="text-sm text-gray-600 dark:text-gray-400">
                            {systemHealth?.models?.length || 0} models installed
                          </p>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                <div>
                <div>
                  <h3 className="text-lg font-semibold mb-4">Installation Guide</h3>
                  <div className="space-y-4">
                    <div className="p-4 bg-blue-50 dark:bg-blue-900/20 rounded-lg border border-blue-200 dark:border-blue-800">
                      <h4 className="font-medium mb-2">1. Install Ollama</h4>
                      <p className="text-sm text-gray-600 dark:text-gray-400 mb-2">
                        Download and install Ollama from{' '}
                        <a 
                          href="https://ollama.ai" 
                          target="_blank" 
                          rel="noopener noreferrer"
                          className="text-blue-600 hover:text-blue-800 underline"
                        >
                          ollama.ai
                        </a>
                      </p>
                      <div className="bg-gray-900 text-green-400 p-3 rounded font-mono text-sm">
                        # macOS<br/>
                        brew install ollama<br/><br/>
                        # Start the service<br/>
                        ollama serve
                      </div>
                    </div>

                    <div className="p-4 bg-green-50 dark:bg-green-900/20 rounded-lg border border-green-200 dark:border-green-800">
                      <h4 className="font-medium mb-2">2. Pull a Code Model</h4>
                      <p className="text-sm text-gray-600 dark:text-gray-400 mb-2">
                        Install a specialized coding model for best results:
                      </p>
                      <div className="bg-gray-900 text-green-400 p-3 rounded font-mono text-sm">
                        # Recommended models<br/>
                        ollama pull codestral<br/>
                        ollama pull deepseek-coder<br/>
                        ollama pull llama2
                      </div>
                    </div>

                    <div className="p-4 bg-purple-50 dark:bg-purple-900/20 rounded-lg border border-purple-200 dark:border-purple-800">
                      <h4 className="font-medium mb-2">3. Verify Installation</h4>
                      <p className="text-sm text-gray-600 dark:text-gray-400 mb-2">
                        Check if everything is working:
                      </p>
                      <div className="bg-gray-900 text-green-400 p-3 rounded font-mono text-sm">
                        curl http://localhost:11434/api/tags
                      </div>
                    </div>
                  </div>
                </div>

                <div>
                  <h3 className="text-lg font-semibold mb-4">Performance Tips</h3>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="p-4 bg-yellow-50 dark:bg-yellow-900/20 rounded-lg">
                      <h4 className="font-medium mb-2">🚀 Speed Optimization</h4>
                      <ul className="text-sm space-y-1 text-gray-600 dark:text-gray-400">
                        <li>• Use SSD storage for index files</li>
                        <li>• Close other resource-heavy apps</li>
                        <li>• Enable GPU acceleration if available</li>
                      </ul>
                    </div>
                    <div className="p-4 bg-orange-50 dark:bg-orange-900/20 rounded-lg">
                      <h4 className="font-medium mb-2">💾 Memory Management</h4>
                      <ul className="text-sm space-y-1 text-gray-600 dark:text-gray-400">
                        <li>• Recommended: 8GB+ RAM</li>
                        <li>• Large repos: 16GB+ RAM</li>
                        <li>• Consider excluding build folders</li>
                      </ul>
                    </div>
                  </div>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
                  -xs text-gray-500">
                  lines {result.start_line}-{result.end_line}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs px-2 py-1 bg-blue-100 dark:bg-blue-900 text-blue-700 dark:text-blue-300 rounded">
                  {result.language}
                </span>
                <span className="text